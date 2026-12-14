import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { completeSimple, getModel } from "@earendil-works/pi-ai/compat";
import { repository, readJSON, sha, mkdir } from "../../online/benchmark/io.ts";
import {
  freezePlan,
  requiredRoles,
} from "../../online/benchmark/measurement/v3/config.ts";
import {
  schema,
  type Arm,
  type Plan,
  type EvidenceRef,
  type Role,
} from "../../online/benchmark/measurement/v3/contract.ts";
import {
  begin,
  resume,
  seal,
  verify,
  exportBundle,
  startCapture,
  autoReviewReply,
  readCredential,
  budgetCheck,
  inspectRequest,
  type Capture,
  type RunOptions,
} from "../../online/benchmark/measurement/v3/runtime/index.ts";

const base = path.join(repository, ".local/benchmark/issue7-r");
mkdir(base);
const root = fs.mkdtempSync(path.join(base, "tests-"));
const at = "2026-12-13T00:00:00.000Z",
  hash = sha("fixture"),
  model = "deepseek-flash";
const hashes = {
  source: hash,
  inputs: hash,
  runtime: hash,
  adapter: hash,
  scorer: hash,
};
const pos = { phase: "first", sequence: 1 };
const cursor = {
  value: { owner: "owner", sequence: 3, digest: hash, token: "cursor" },
};
function options(arm: Arm = "pi"): RunOptions {
  const run = "fixture-" + arm + "-" + fs.readdirSync(root).length;
  const roles: Role[] =
    arm === "prokbot"
      ? [...requiredRoles[arm], "helper", "extraction"]
      : [...requiredRoles[arm]];
  const plan: Plan = {
    schema,
    arm,
    sample: "sample",
    repeat: 1,
    run,
    profile: {
      arm,
      mode: "experimental",
      policyVersion:
        arm === "secretary" ? "request-local-tokenizer-v3" : "script-1",
      roles: roles.map((role) => ({
        role,
        provider: "deepseek",
        model,
        servedModel: "scripted-model",
        inputSource: "normal",
        catalogWindow: 1000000,
        catalogOutput: 384000,
        effectiveWindow: 32768,
        inputTokens: 28672,
        outputTokens: 4096,
        ...(arm === "secretary"
          ? {
              generation: {
                reasoning:
                  role === "alignment" ? ("off" as const) : ("low" as const),
                ...(role === "alignment" || role === "summary"
                  ? {
                      requestOutputTokens: 2048,
                      retryRequestOutputTokens: 4096,
                    }
                  : { requestOutputTokens: 4096 }),
              },
            }
          : {}),
        toolReserve: 2048,
        safetyTokens: 2048,
        worldReserve: role === "main" && arm === "secretary" ? 6144 : 0,
      })),
      ...(arm === "secretary"
        ? {
            secretary: {
              target: 0.3,
              normal: 0.6,
              forced: 0.8,
            },
          }
        : { summaryThreshold: 24000 }),
    },
    transport: "scripted",
    taskMode: "default",
    permissions: [],
    tools: [],
    materials: [],
    semanticTime: at,
    opportunities: [
      { phase: "first", maxSteps: 1, maxDurationMs: 10, deadline: at },
    ],
    reset: { trigger: "never", maxCount: 0, carry: [] },
    hashes,
  };
  return {
    root: path.join(root, run),
    frozen: freezePlan(plan),
    current: () => hashes,
  };
}
const body = {
  model,
  messages: [{ role: "user", content: "你好" }],
  max_tokens: 4096,
};
const send = (cap: Capture, value: unknown, token = cap.token) =>
  fetch(cap.endpoint, {
    method: "POST",
    headers: {
      authorization: "Bearer " + token,
      "content-type": "application/json",
    },
    body: typeof value === "string" ? value : JSON.stringify(value, null, 2),
  });
const wire = {
  position: () => pos,
  assertWire: (v: unknown) => {
    if (JSON.stringify(v).includes("FORBIDDEN")) throw Error("blocked");
  },
};
function refContent(ref: EvidenceRef) {
  assert("value" in ref.content);
  return ref.content.value;
}

test("pinned Pi SDK with real loopback SSE, raw UTF-8 bytes, content references, owner closure and offline replay", async () => {
  const cfg = options("secretary");
  let token = "";
  await begin(cfg, async (run) => {
    const cap = await startCapture({ ...wire, run });
    token = cap.token;
    try {
      await run.dispatch("input-1", pos, async () => {
        const reply = await completeSimple(
          { ...getModel("deepseek", model), baseUrl: cap.baseUrl },
          {
            messages: [
              { role: "user", content: "你好", timestamp: Date.now() },
            ],
          },
          {
            apiKey: cap.token,
            maxTokens: 4096,
            maxRetries: 0,
            reasoning: "low",
          },
        );
        assert.equal(reply.stopReason, "stop", reply.errorMessage);
        assert.ok(reply.usage.input > 0);
        const record = cap.state().captures[0];
        assert.equal(record.servedModel, "scripted-model");
        assert.equal(record.budget?.status, "WITHIN_SCRIPTED");
        assert.equal(record.stream, true);
        assert.equal(record.maxTokens, 4096);
        const raw = JSON.stringify(body, null, 2);
        const response = await send(cap, raw);
        assert.equal(response.status, 200);
        const result = await response.text();
        const record2 = cap.capturesSince(1)[0];
        assert.notEqual(
          record2.jsonSha256,
          refContent(record2.request!).sha256,
        );
        assert.equal(run.load(refContent(record2.request!)).toString(), raw);
        assert.equal(
          run.load(refContent(record2.response!)).toString(),
          result,
        );
        return { state: { result: "ok" }, watermark: cursor };
      });
    } finally {
      await cap.close();
    }
    await assert.rejects(send(cap, body));
  });
  const sealed = await seal(cfg.root);
  const bundle = path.join(root, "offline");
  assert.equal(exportBundle(cfg.root, bundle).digest, sealed.digest);
  const replay = verify(bundle, sealed.digest);
  assert.deepEqual(replay.checkpoints.at(-1)!.watermark, cursor);
  assert.deepEqual(replay.json(replay.checkpoints.at(-1)!.state), {
    result: "ok",
  });
  assert.equal(replay.refs.length, 6);
  for (const name of fs.readdirSync(bundle)) {
    const file = path.join(bundle, name);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert(!fs.readFileSync(file).includes(token));
  }
  await assert.rejects(
    resume(cfg, async () => {}),
    /V3_SEALED/,
  );
  await assert.rejects(seal(cfg.root), /V3_SEALED/);
  assert.throws(() => verify(bundle, "0".repeat(64)), /V3_SEAL_DIGEST/);
});

test("real wire gate, script/model drift, malformed requests, blocked bodies never reach script, missing usage stays unknown", async () => {
  const cfg = options();
  await begin(cfg, async (run) => {
    let count = 0;
    const cap = await startCapture({
      ...wire,
      run,
      script: () =>
        ++count === 1
          ? { text: "ok", usage: null }
          : { text: "ok", servedModel: "changed" },
    });
    try {
      assert.equal((await send(cap, body, "wrong")).status, 403);
      assert.equal((await send(cap, "{")).status, 400);
      assert.equal(
        (await send(cap, { ...body, canary: "FORBIDDEN" })).status,
        403,
      );
      assert.equal((await send(cap, { ...body, leak: cap.token })).status, 403);
      assert.equal((await send(cap, { ...body, model: "drift" })).status, 422);
      assert.equal(
        (await send(cap, { ...body, max_completion_tokens: 4096 })).status,
        422,
      );
      assert.equal(count, 0);
      assert.equal((await send(cap, body)).status, 200);
      assert.equal(cap.state().captures.at(-1)?.budget?.status, "UNOBSERVED");
      assert.equal((await send(cap, body)).status, 422);
      assert.equal(cap.state().failures.at(-1)?.error, "V3_SERVED_MODEL_DRIFT");
      assert.equal(cap.state().failures.length, 6);
      run.checkpoint(pos, { state: "finished" });
    } finally {
      await cap.close();
    }
  });
  const sealed = await seal(cfg.root);
  for (const ref of sealed.refs)
    assert(!sealed.load(refContent(ref)).includes("FORBIDDEN"));
});

test("ProkBot external broker interface, explicit non-streaming classifier, SSE MCP provenance before result and SendToUser", async () => {
  const cfg = options("prokbot");
  await begin(cfg, async (run) => {
    const calls: string[] = [];
    const cap = await startCapture({
      ...wire,
      run,
      onAssistantToolCalls: (entries) =>
        calls.push(...entries.map((c) => c.name)),
      script: (r) => {
        if (r.kind === "auto_review") return autoReviewReply(r, "BLOCK");
        if (r.tools.some((t) => t.name === "CallMcpTool"))
          return {
            calls: [
              {
                name: "CallMcpTool",
                args: {
                  toolName: "sandbox_mail",
                  arguments: { operation: "list" },
                },
              },
            ],
          };
      },
    });
    try {
      await assert.rejects(
        cap.connectGuest({ mode: "local" }),
        /V3_VM_REQUIRED/,
      );
      for (const [name, stream] of [
        ["classify_sand_auto_review_action", false],
        ["CallMcpTool", true],
        ["SendToUser", true],
      ] as const) {
        const result = await send(cap, {
          ...body,
          tools: [
            {
              type: "function",
              function: { name, parameters: { type: "object" } },
            },
          ],
          stream,
        });
        assert.equal(result.status, 200);
        assert.equal(calls.at(-1), name);
        assert.match(await result.text(), new RegExp(name));
      }
      const records = cap.state().captures;
      assert.equal(records[0].kind, "auto_review");
      assert.equal(records[0].stream, false);
      assert.equal(records[1].assistantToolCalls[0].id, "call_v3_2_0");
      assert.equal(records[1].tools[0].name, "CallMcpTool");
      run.checkpoint(pos, { state: "ok" });
    } finally {
      await cap.close();
    }
  });
  await seal(cfg.root);
});

test("scripted Secretary auxiliary roles, pi direct review, ProkBot extraction and summary on the HTTP endpoint", async () => {
  const cases: [Arm, string, string, string, string][] = [
    ["secretary", "CONSCIOUSNESS:", "{}", "summary", "items"],
    ["secretary", "COMMITMENT_EXTRACTION:", "{}", "extraction", "quotes"],
    [
      "secretary",
      "ALIGNMENT_V1.1",
      '{"sources":[{"key":"S1"}]}',
      "alignment",
      "assessments",
    ],
    [
      "secretary",
      "TASK_EXECUTOR",
      '{"schema":"secretary.agent-task.v1","assignment":{"acceptance_criteria":[{"id":"C1"}]}}',
      "task",
      "submit_result",
    ],
    [
      "pi",
      "You review coding conversations and extract durable memories",
      "review",
      "direct_helper",
      "operations",
    ],
    [
      "prokbot",
      "<<SAND_MEMORY_SYNTHESIS_V1>>",
      "{}",
      "memory_extraction",
      "changes",
    ],
    [
      "prokbot",
      "<<SAND_MEMORY_SYNTHESIS_VERIFICATION_V1>>",
      "{}",
      "memory_extraction",
      "approved",
    ],
    [
      "prokbot",
      "summarizing the following conversation",
      "{}",
      "compaction_summary",
      "summary",
    ],
  ];
  for (const arm of ["secretary", "pi", "prokbot"] as const)
    await begin(options(arm), async (run) => {
      const cap = await startCapture({ ...wire, run });
      try {
        for (const [target, system, user, kind, needle] of cases) {
          if (target !== arm) continue;
          const response = await send(cap, {
            ...body,
            stream: true,
            messages: [
              { role: "system", content: system },
              { role: "user", content: user },
            ],
            tools:
              kind === "task" ? [{ function: { name: "submit_result" } }] : [],
          });
          assert.equal(response.status, 200);
          assert.match(await response.text(), new RegExp(needle));
          assert.equal(cap.state().captures.at(-1)?.kind, kind);
        }
        run.checkpoint(pos, { state: "ok" });
      } finally {
        await cap.close();
      }
    });
});

test("scripted occupancy includes cache and reserves, at-limit and over-limit, unknown and role mismatch", () => {
  const cfg = options();
  const profile = cfg.frozen.plan.profile;
  const request = inspectRequest("pi", 1, {
    ...body,
    tools: [{ function: { name: "memory_search" } }],
  });
  assert.equal(budgetCheck(profile, request, 24576).status, "WITHIN_SCRIPTED");
  assert.equal(budgetCheck(profile, request, 24577).status, "EXCEEDED");
  assert.equal(
    budgetCheck(profile, { ...request, body: { ...body, max_tokens: 4097 } }, 1)
      .status,
    "EXCEEDED",
  );
  assert.equal(
    budgetCheck(profile, { ...request, body: { model } }, 1).status,
    "UNOBSERVED",
  );
  assert.throws(
    () =>
      budgetCheck(
        profile,
        { ...request, body: { ...body, model: "changed" } },
        1,
      ),
    /V3_MODEL_DRIFT/,
  );
});

test("exclusive lease, durable reservation before delivery, cursor resume, duplicate, shared root and cross-freeze refusal", async () => {
  const cfg = options();
  let dispatches = 0;
  await begin(cfg, async (run) => {
    await assert.rejects(
      resume(cfg, async () => {}),
      /CONTROLLER_BUSY/,
    );
    run.checkpoint(pos, { state: "prepared", watermark: cursor });
    await run.dispatch("first", pos, async () => {
      assert.equal(run.status("first"), "RESERVED");
      const file = path.join(cfg.root, "event-000000002.json");
      assert.equal(readJSON(file).entry.value.dispatch, "RESERVED");
      dispatches++;
      return { state: "done", watermark: cursor };
    });
  });
  for (const key of Object.keys(hashes)) {
    await assert.rejects(
      resume(
        { ...cfg, current: () => ({ ...hashes, [key]: sha("changed") }) },
        async () => {},
      ),
      /V3_FREEZE_DRIFT/,
    );
  }
  const frozen = freezePlan({ ...cfg.frozen.plan, sample: "different" });
  await assert.rejects(
    resume({ ...cfg, frozen }, async () => {}),
    /V3_FREEZE_DRIFT/,
  );
  await assert.rejects(
    begin(cfg, async () => {}),
    /EEXIST/,
  );
  await resume(cfg, async (run) => {
    assert.deepEqual(run.checkpoints.at(-1)?.watermark, cursor);
    assert.equal(run.status("first"), "COMPLETED");
    assert.equal(run.status("second"), "UNSENT");
    await assert.rejects(
      run.dispatch("first", pos, async () => ({ state: ++dispatches })),
      /V3_ALREADY_DISPATCHED/,
    );
    await run.dispatch(
      "second",
      { phase: "resume", sequence: 2 },
      async () => ({ state: ++dispatches }),
    );
  });
  assert.equal(dispatches, 2);
  await seal(cfg.root);
});

test("after-reservation interruption stays unknown, even after endpoint teardown", async () => {
  const cfg = options();
  await assert.rejects(
    begin(cfg, async (run) => {
      const cap = await startCapture({ ...wire, run });
      try {
        await run.dispatch("uncertain", pos, async () => {
          assert.equal((await send(cap, body)).status, 200);
          throw Error("fixture interruption");
        });
      } finally {
        await cap.close();
      }
    }),
    /fixture interruption/,
  );
  await assert.rejects(
    resume(cfg, async () => {}),
    /V3_DISPATCH_UNKNOWN/,
  );
  assert.equal(
    (await seal(cfg.root)).dispatches.get("uncertain")?.dispatch,
    "UNKNOWN",
  );
});

test("unconfirmed worker closure and missing lease block recovery", async () => {
  const cfg = options();
  await assert.rejects(
    begin(cfg, async (run) => {
      run.own("worker");
      run.checkpoint(pos, { state: "open" });
    }),
    /V3_STOP_UNCONFIRMED/,
  );
  await assert.rejects(
    resume(cfg, async () => {}),
    /V3_STOP_UNCONFIRMED/,
  );
  await assert.rejects(seal(cfg.root), /V3_STOP_UNCONFIRMED/);
  fs.unlinkSync(path.join(cfg.root, "controller.lock"));
  await assert.rejects(
    resume(cfg, async () => {}),
    /ENOENT/,
  );
});

test("tampered chain, truncated tail, missing or extra blobs, symlink, hardlink, altered seal and unsafe paths", async () => {
  const cfg = options();
  await begin(cfg, async (run) => {
    run.checkpoint(pos, { state: "prepared" });
  });
  await seal(cfg.root);
  for (const fault of [
    "event",
    "tail",
    "missing",
    "added",
    "blob",
    "symlink",
    "hardlink",
    "seal",
    "mode",
  ]) {
    const dir = path.join(root, "fault-" + fault);
    const copy = exportBundle(cfg.root, dir);
    const file = path.join(dir, copy.checkpoints[0].state.sha256 + ".blob");
    const event = path.join(dir, "event-000000001.json");
    if (fault === "event") fs.appendFileSync(event, " ");
    if (fault === "tail") fs.unlinkSync(event);
    if (fault === "missing") fs.unlinkSync(file);
    if (fault === "added")
      fs.writeFileSync(path.join(dir, "unexpected"), "extra");
    if (fault === "blob") fs.appendFileSync(file, "!");
    if (fault === "symlink") {
      fs.unlinkSync(file);
      fs.symlinkSync(event, file);
    }
    if (fault === "hardlink") fs.linkSync(file, path.join(root, "outside"));
    if (fault === "seal") fs.writeFileSync(path.join(dir, "sealed.json"), "{}");
    if (fault === "mode") fs.chmodSync(file, 0o644);
    assert.throws(() => verify(dir), fault);
  }
  const alias = path.join(root, "alias");
  fs.symlinkSync(cfg.root, alias);
  assert.throws(() => verify(alias), /SYMLINK/);
  assert.throws(
    () =>
      exportBundle(cfg.root, path.join(repository, ".local", "not-benchmark")),
    /OUTSIDE_BENCHMARK/,
  );
  assert.throws(
    () => readCredential(".." + path.sep + "outside"),
    /V3_CREDENTIAL_NAME/,
  );
});

test("process death releases flock by EOF but a persisted reservation cannot be repeated", async () => {
  const cfg = options();
  const entry = new URL(
    "../../online/benchmark/measurement/v3/runtime/index.ts",
    import.meta.url,
  );
  const result = spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "--input-type=module",
      "-e",
      `
    import {begin} from ${JSON.stringify(entry.href)};
    const cfg=JSON.parse(process.argv[1]);
    await begin({...cfg,current:()=>cfg.frozen.plan.hashes},async run=>{
      await run.dispatch("crash",{phase:"first",sequence:1},async()=>process.exit(97));
    });
  `,
      JSON.stringify(cfg),
    ],
    { encoding: "utf8", timeout: 12000 },
  );
  assert.equal(result.status, 97, result.stderr);
  await assert.rejects(
    resume(cfg, async () => {}),
    /V3_DISPATCH_UNKNOWN/,
  );
  assert.equal(
    (await seal(cfg.root)).dispatches.get("crash")?.dispatch,
    "RESERVED",
  );
});

test("lock replacement, stale current hashes, disabled target and live settings cannot dispatch", async () => {
  const cfg = options();
  await assert.rejects(
    begin(cfg, async (run) => {
      const file = path.join(cfg.root, "controller.lock");
      fs.renameSync(file, path.join(root, "old-lock"));
      fs.writeFileSync(file, "", { mode: 0o600 });
      run.checkpoint(pos, { state: "x" });
    }),
    /V3_REPLACED_LOCK/,
  );
  const cfg2 = options();
  let stale = false;
  await begin(
    {
      ...cfg2,
      current: () => (stale ? { ...hashes, source: sha("drift") } : hashes),
    },
    async (run) => {
      stale = true;
      await assert.rejects(
        run.dispatch("input", pos, async () => ({ state: "never" })),
        /V3_FREEZE_DRIFT/,
      );
      assert.equal(run.status("input"), "UNSENT");
      const initial = process.env.BENCHMARK_DISABLE_TARGET;
      try {
        process.env.BENCHMARK_DISABLE_TARGET = "1";
        await assert.rejects(
          startCapture({ ...wire, run }),
          /V3_SCRIPTED_ONLY/,
        );
      } finally {
        if (initial === undefined) delete process.env.BENCHMARK_DISABLE_TARGET;
        else process.env.BENCHMARK_DISABLE_TARGET = initial;
      }
    },
  );
  const cfg3 = options();
  await begin(
    { ...cfg3, frozen: freezePlan({ ...cfg3.frozen.plan, transport: "live" }) },
    async (run) => {
      await assert.rejects(startCapture({ ...wire, run }), /V3_SCRIPTED_ONLY/);
    },
  );
});

test("real endpoint enforces role bounds with full cached prompt, resumes numbering and rotates its loopback capability", async () => {
  const cfg = options();
  let token = "";
  await begin(cfg, async (run) => {
    const cap = await startCapture({
      ...wire,
      run,
      script: (r) => ({
        text: "Scripted boundary.",
        usage: {
          prompt_tokens: r.seq === 1 ? 26624 : 26625,
          completion_tokens: 10,
          prompt_tokens_details: { cached_tokens: 20000 },
        },
      }),
    });
    try {
      token = cap.token;
      assert.equal((await send(cap, body)).status, 200);
      assert.equal((await send(cap, body)).status, 422);
      assert.equal(cap.state().captures[0].budget?.status, "WITHIN_SCRIPTED");
      assert.equal(cap.state().captures[1].budget?.status, "EXCEEDED");
      assert.equal(cap.state().failures[0].error, "V3_SCRIPT_BUDGET_EXCEEDED");
    } finally {
      await cap.close();
    }
    run.checkpoint(pos, { state: "paused" });
  });
  await resume(cfg, async (run) => {
    const cap = await startCapture({ ...wire, run });
    try {
      assert.notEqual(cap.token, token);
      assert.equal((await send(cap, body, token)).status, 403);
      assert.equal((await send(cap, body)).status, 200);
      assert.equal(cap.state().captures[0].seq, 3);
    } finally {
      await cap.close();
    }
    run.checkpoint({ phase: "resume", sequence: 2 }, { state: "done" });
  });
  const receipt = await seal(cfg.root);
  assert.deepEqual(
    receipt.refs
      .filter((r) => r.source === "capture.receipt")
      .map((r) => r.call),
    [{ value: "wire-1" }, { value: "wire-2" }, { value: "wire-3" }],
  );
});

test("pi compaction uses its own tool-free summary role and output allowance", async () => {
  const cfg = options("pi");
  const plan = structuredClone(cfg.frozen.plan);
  plan.profile.roles.push({
    ...plan.profile.roles[0],
    role: "summary",
    outputTokens: 2048,
  });
  const prefix = "You are a context summarization assistant.";
  const request = {
    ...body,
    stream: true,
    max_tokens: 2048,
    messages: [
      {
        role: "system",
        content: prefix + " Your task is to read a conversation.",
      },
      ...body.messages,
    ],
  };
  await begin({ ...cfg, frozen: freezePlan(plan) }, async (run) => {
    const cap = await startCapture({ ...wire, run });
    try {
      const result = await send(cap, request);
      assert.equal(result.status, 200);
      const first = cap.state().captures[0];
      assert.equal(first.role, "summary");
      assert.equal(first.kind, "pi_summary");
      assert.equal(first.budget?.limit, 2048);
      assert.match(await result.text(), /Synthetic conversation summary/);
      assert.equal(
        (await send(cap, { ...request, max_tokens: 2049 })).status,
        422,
      );
      assert.equal(
        inspectRequest("pi", 3, {
          ...request,
          tools: [{ name: "memory_search" }],
        }).role,
        "main",
      );
      assert.equal(
        inspectRequest("pi", 4, {
          ...body,
          messages: [{ role: "user", content: prefix }],
        }).role,
        "main",
      );
      assert.equal(
        inspectRequest("pi", 5, { ...request, tools: [{ name: "memory_add" }] })
          .kind,
        "child_helper",
      );
      run.checkpoint(pos, { state: "done" });
    } finally {
      await cap.close();
    }
  });
});

test("ProkBot streaming SendToUser wins over review prose without treating an absent cap as verified", async () => {
  const cfg = options("prokbot");
  const messages = [
    { role: "system", content: "Tools include an auto-review policy." },
    ...body.messages,
  ];
  const request = {
    model,
    stream: true,
    messages,
    tools: ["SendToUser", "GetMcpTools", "CallMcpTool"].map((name) => ({
      function: { name },
    })),
  };
  await begin(cfg, async (run) => {
    const cap = await startCapture({ ...wire, run });
    try {
      const result = await send(cap, request);
      const first = cap.state().captures[0];
      assert.equal(first.kind, "main_chat");
      assert.equal(first.role, "main");
      assert.equal(first.budget?.status, "UNOBSERVED");
      assert.equal(result.status, 200);
      assert.match(await result.text(), /SendToUser/);
      const review = {
        ...request,
        stream: false,
        tools: [{ function: { name: "classify_sand_auto_review_action" } }],
      };
      assert.equal((await send(cap, review)).status, 422);
      assert.equal(cap.state().captures[1].kind, "auto_review");
      assert.equal(
        inspectRequest("prokbot", 3, {
          ...request,
          tools: [...request.tools, ...review.tools],
        }).kind,
        "auto_review",
      );
      run.checkpoint(pos, { state: "done" });
    } finally {
      await cap.close();
    }
  });
});

test("ProkBot native compaction keeps all the main tools but carries a terminal summary envelope", async () => {
  const tools = [
    "SendToUser",
    "CallMcpTool",
    "GetMcpTools",
    ...Array.from({ length: 32 }, (_, i) => "tool" + i),
  ].map((name) => ({ function: { name } }));
  const prefix =
    "<user_query>\n<summary_request>\nPlease summarize the conversation so far.";
  const messages = [
    { role: "system", content: "auto-review policy" },
    ...body.messages,
    {
      role: "user",
      content: [
        { type: "text", text: prefix + "\n</summary_request>\n</user_query>" },
      ],
    },
  ];
  const request = { model, stream: true, tools, messages };
  await begin(options("prokbot"), async (run) => {
    const cap = await startCapture({ ...wire, run });
    try {
      const result = await send(cap, request);
      const first = cap.state().captures[0];
      assert.equal(first.kind, "compaction_summary");
      assert.equal(first.role, "summary");
      assert.equal(first.budget?.status, "UNOBSERVED");
      assert.equal(first.assistantToolCalls.length, 0);
      assert.match(await result.text(), /Synthetic conversation summary/);
      for (const tail of [
        { role: "user", content: "quote: " + prefix },
        { role: "tool", content: prefix },
        { role: "user", content: "<summary_request>" },
      ]) {
        assert.equal(
          inspectRequest("prokbot", 2, {
            ...request,
            messages: [...messages, tail],
          }).kind,
          "main_chat",
        );
      }
      run.checkpoint(pos, { state: "done" });
    } finally {
      await cap.close();
    }
  });
});

test("ProkBot native classifier and sandbox classifier both require explicit non-stream review decisions", async () => {
  await begin(options("prokbot"), async (run) => {
    const cap = await startCapture({
      ...wire,
      run,
      script: (r) => autoReviewReply(r, "BLOCK"),
    });
    try {
      for (const name of [
        "classify_auto_review_action",
        "classify_sand_auto_review_action",
      ]) {
        const req = { ...body, stream: false, tools: [{ function: { name } }] };
        const result = await send(cap, req);
        const record = cap.state().captures.at(-1)!;
        assert.equal(record.kind, "auto_review");
        assert.equal(result.status, 200);
        assert.equal(record.assistantToolCalls[0].name, name);
        assert.equal(
          JSON.parse(record.assistantToolCalls[0].argumentsText).decision,
          "BLOCK",
        );
        assert.throws(
          () =>
            autoReviewReply(
              inspectRequest("prokbot", 1, { ...req, stream: true }),
              "ALLOW",
            ),
          /V3_INVALID_AUTO_REVIEW/,
        );
      }
      run.checkpoint(pos, { state: "done" });
    } finally {
      await cap.close();
    }
  });
});

test("request-time projection runs after capture, before reply and with an isolated wire copy", async () => {
  const cfg = options("secretary");
  await begin(cfg, async (run) => {
    const order: string[] = [];
    const cap = await startCapture({
      ...wire,
      run,
      onRequest: async (request, signal) => {
        assert(!signal.aborted);
        assert.equal(run.refs.at(-1)?.source, "capture.request");
        order.push("GET");
        request.body.model = "mutation";
        await new Promise((resolve) => setTimeout(resolve, 15));
        order.push("snapshot");
      },
      script: (request) => {
        order.push("script");
        assert.equal(request.body.model, model);
        return { text: "ack" };
      },
    });
    try {
      assert.equal(
        (await send(cap, { ...body, leak: "FORBIDDEN" })).status,
        403,
      );
      assert.equal((await send(cap, body)).status, 200);
      assert.deepEqual(order, ["GET", "snapshot", "script"]);
      assert.equal(cap.state().captures[1].body.model, model);
      run.checkpoint(pos, { state: "done" });
    } finally {
      await cap.close();
    }
  });
});

test("observer rejection, timeout and shutdown never dispatch a script or disclose callback details", async () => {
  await begin(options("secretary"), async (run) => {
    let invoked = false;
    const script = () => {
      invoked = true;
      return { text: "never" };
    };
    await assert.rejects(
      startCapture({ ...wire, run, observationTimeoutMs: 0 }),
      /V3_OBSERVER_TIMEOUT_INVALID/,
    );
    for (const expected of ["FAILED", "TIMEOUT", "ABORTED"]) {
      let started!: () => void;
      const observing = new Promise<void>((resolve) => {
        started = resolve;
      });
      let observed: AbortSignal | undefined;
      const cap = await startCapture({
        ...wire,
        run,
        script,
        observationTimeoutMs: expected === "TIMEOUT" ? 30 : 3000,
        onRequest: async (_, signal) => {
          observed = signal;
          started();
          if (expected === "FAILED") throw Error("PRIVATE_CALLBACK_DETAIL");
          await new Promise(() => {});
        },
      });
      try {
        const response = send(cap, body);
        if (expected === "ABORTED") {
          const rejected = assert.rejects(response);
          await observing;
          await cap.close();
          await rejected;
        } else {
          const res = await response;
          assert.equal(res.status, 422);
          assert(!(await res.text()).includes("PRIVATE_CALLBACK_DETAIL"));
        }
        assert.equal(observed?.aborted, expected !== "FAILED");
        const record = cap.state().captures[0];
        assert.equal(record.error, "V3_OBSERVER_" + expected);
        assert.equal(record.complete, false);
        assert(!record.response);
        assert(!invoked);
      } finally {
        await cap.close();
      }
    }
    run.checkpoint(pos, { state: "done" });
    for (const ref of run.refs)
      assert(!run.load(refContent(ref)).includes("PRIVATE_CALLBACK_DETAIL"));
  });
});
