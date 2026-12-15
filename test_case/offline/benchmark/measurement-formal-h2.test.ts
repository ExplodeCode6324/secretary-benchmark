import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import path from "node:path";
import http from "node:http";
import fs from "node:fs";
import { repository, sha } from "../../online/benchmark/io.ts";
import { secretaryProfile } from "../../online/benchmark/measurement/v3/secretary/budget.ts";
import type {
  Arm,
  Role,
} from "../../online/benchmark/measurement/v3/contract.ts";
import {
  go,
  formalDigest,
  assertFormalSpec,
  freezeFormal,
  verifyFrozen,
  formalRoot,
  formalPrefix,
  statusFormal,
  stopFormal,
  prepareFormal,
  executeFormal,
  sealFormal,
  verifyFormal,
  exportFormal,
  startFormalCapture,
  sendFormal,
  parseResponse,
  type FormalSpec,
  type FormalCapture,
  type Recovery,
} from "../../online/benchmark/measurement/formal/index.ts";

const at = "2026-12-14T00:00:00.000Z";
const hash = sha("offline"),
  id = () => "fixture-" + randomUUID();
function spec(endpoint: string, arm: Arm = "secretary", count = 1): FormalSpec {
  const profile = secretaryProfile(100000);
  if (arm !== "secretary") {
    profile.arm = arm;
    delete profile.secretary;
    profile.policyVersion = "native-v3.1";
    profile.summaryThreshold = 68000;
    const roles: Role[] = ["main", "helper", "summary"];
    if (arm === "prokbot") roles.push("extraction");
    profile.roles = roles.map((role) => ({
      role,
      provider: go.provider,
      model: go.model,
      servedModel: go.served,
      inputSource: "native",
      catalogWindow: 1000000,
      catalogOutput: 384000,
      inputTokens: 100000,
      effectiveWindow: 100000,
      outputTokens: role === "helper" && arm === "prokbot" ? 16000 : 4096,
      toolReserve: 0,
      safetyTokens: arm === "pi" ? 4096 : 0,
      worldReserve: 0,
    }));
  }
  for (const r of profile.roles)
    Object.assign(r, {
      provider: go.provider,
      model: go.model,
      servedModel: go.served,
    });
  return {
    schema: "formal-v1",
    purpose: "window",
    track: "private",
    plan: {
      schema: "measurement-v3",
      run: id(),
      arm,
      profile,
      transport: "live",
      taskMode: "default",
      sample: "R08",
      repeat: 1,
      permissions: ["isolated"],
      tools: [],
      materials: [],
      semanticTime: at,
      opportunities: [
        { phase: "check", maxSteps: 1, maxDurationMs: 1000, deadline: at },
      ],
      reset: { trigger: "never", maxCount: 0, carry: [] },
      ...(arm === "prokbot"
        ? {
            prokbotBuild: {
              variant: "original",
              manifestSha256: hash,
              fingerprint: hash,
              hostImageId: "sha256:" + hash,
            },
          }
        : {}),
      hashes: {
        source: hash,
        inputs: hash,
        adapter: hash,
        runtime: hash,
        scorer: hash,
      },
    },
    actions: Array.from({ length: count }, (_, i) => ({
      key: "action-" + i,
      phase: "deliver",
      sequence: i + 1,
      inputSha256: formalDigest({ i }),
    })),
    bindings: {
      batch: hash,
      domain: hash,
      initial: hash,
      prompts: hash,
      materials: hash,
      schedule: hash,
      controls: hash,
      evidence: hash,
      policy: hash,
    },
    idleMs: 5000,
    backoffMs: 100,
    route: { kind: "fixture", endpoint },
  };
}
const unused = "http://127.0.0.1:1/v1/chat/completions";
const proof = (cursor: number, head = hash): Recovery => ({
  domain: hash,
  cursor,
  head,
  process: "STOPPED",
  effects: "RECONCILED",
  evidenceSha256: hash,
});
async function create(t: TestContext, s: FormalSpec) {
  const current = () => s,
    id = s.plan.run,
    root = formalRoot(id);
  const { freeze } = await prepareFormal({ current });
  t.after(() => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(path.join(path.dirname(root), ".stop-" + sha(id) + "-1"), {
      force: true,
    });
  });
  return { current, id, freeze };
}
function answer(stream = true, model: string = go.model, call = false) {
  const base = { model, id: randomUUID() };
  const usage = {
    prompt_tokens: 25,
    completion_tokens: 10,
    completion_tokens_details: { reasoning_tokens: 0 },
  };
  const message = {
    role: "assistant",
    content: "ok",
    ...(call
      ? {
          tool_calls: [
            {
              index: 0,
              id: "call-a",
              function: { name: "echo", arguments: '{"x":1}' },
            },
          ],
        }
      : {}),
  };
  if (!stream)
    return JSON.stringify({
      ...base,
      choices: [{ index: 0, finish_reason: "stop", message }],
      usage,
    });
  return (
    [
      { ...base, choices: [{ index: 0, delta: message, finish_reason: null }] },
      {
        ...base,
        choices: [
          { index: 0, finish_reason: call ? "tool_calls" : "stop", delta: {} },
        ],
      },
      { ...base, usage, choices: [] },
    ]
      .map((frame) => "data: " + JSON.stringify(frame) + "\n\n")
      .join("") + "data: [DONE]\n\n"
  );
}
async function fixture(
  t: TestContext,
  respond?: (res: http.ServerResponse, raw: string) => void,
) {
  const received: { raw: string; headers: http.IncomingHttpHeaders }[] = [];
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(Buffer.from(c));
    const raw = Buffer.concat(chunks).toString();
    received.push({ raw, headers: req.headers });
    if (respond) return respond(res, raw);
    const stream = !!JSON.parse(raw).stream;
    res.writeHead(200, {
      "content-type": stream ? "text/event-stream" : "application/json",
    });
    res.end(answer(stream));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return {
    endpoint:
      "http://127.0.0.1:" +
      (server.address() as { port: number }).port +
      "/v1/chat/completions",
    received,
    server,
  };
}
function body(text = "ok") {
  return JSON.stringify({
    model: go.model,
    stream: true,
    stream_options: { include_usage: true },
    reasoning_effort: "low",
    thinking: { type: "enabled" },
    messages: [{ role: "user", content: text }],
    max_tokens: 4096,
  });
}
async function post(c: FormalCapture, raw = body(), key = c.token) {
  const r = await fetch(c.endpoint, {
    method: "POST",
    headers: {
      authorization: "Bearer " + key,
      "content-type": "application/json",
      "x-opencode-session": "test-session",
    },
    body: raw,
  });
  return { http: r.status, raw: await r.text() };
}
test("formal-v1 binds independent scopes and live profiles without enabling v3 scripts", () => {
  for (const arm of ["secretary", "pi", "prokbot"] as const) {
    const s = spec(unused, arm);
    const f = freezeFormal(s);
    assert.deepEqual(verifyFrozen(f), f);
    assert(Object.isFrozen(f.spec.plan.profile.roles));
    s.bindings.batch = sha("other");
    assert.notEqual(freezeFormal(s).freeze, f.freeze);
    assert.throws(() => verifyFrozen({ ...f, spec: s }), /FREEZE_DRIFT/);
    s.plan.profile.roles[0].model = "other";
    assert.throws(() => freezeFormal(s), /FORMAL_ROUTE/);
  }
  const s = spec(unused, "secretary", 2);
  s.actions[1].key = s.actions[0].key;
  assert.throws(() => freezeFormal(s), /ACTION_LIST/);
  for (const endpoint of [
    "https://untrusted.invalid",
    "http://127.0.0.1:1/v1/chat/completions?x",
    "http://127.0.0.1:1@untrusted.invalid:1/v1/chat/completions",
  ])
    assert.throws(() => assertFormalSpec(spec(endpoint)), /LOCAL_ONLY/);
  assert.throws(
    () => freezeFormal({ ...s, extra: 1 } as FormalSpec),
    /FORMAL_SPEC/,
  );
  assert.throws(() => formalRoot("../unsafe"), /FORMAL_RUN/);
});
test("ordered stop, independent ownership check, resume only UNSENT, seal, offline replay and tamper", async (t) => {
  const s = spec(unused, "secretary", 2),
    o = await create(t, s),
    root = formalRoot(o.id);
  let effects = 0;
  const fire = async () => ({ state: { n: ++effects } });
  await executeFormal(o, "run", async (run) => {
    await assert.rejects(
      executeFormal(o, "run", async () => {}),
      /CONTROLLER_BUSY/,
    );
    await assert.rejects(run.step({ i: 1 }, fire), /ACTION_DRIFT/);
    await run.step({ i: 0 }, fire);
    await assert.rejects(
      run.dispatch(s.actions[0].key, s.actions[0], fire),
      /DUPLICATE/,
    );
    stopFormal(o.id);
    assert(run.stopping());
    await assert.rejects(run.step({ i: 1 }, fire), /STOP_REQUESTED/);
  });
  assert.equal(statusFormal(o.id).cursor, 1);
  await assert.rejects(
    executeFormal(o, "resume", async () => {}),
    /RECOVERY_PROOF/,
  );
  await assert.rejects(
    executeFormal(
      { ...o, recover: async () => proof(0) },
      "resume",
      async () => {},
    ),
    /RECOVERY_PROOF/,
  );
  const resume = {
    ...o,
    recover: async () => proof(1, statusFormal(o.id).head.digest),
  };
  s.bindings.domain = sha("new");
  await assert.rejects(
    executeFormal(resume, "resume", async () => {}),
    /FREEZE_DRIFT/,
  );
  s.bindings.domain = hash;
  await executeFormal(resume, "resume", async (run) => {
    assert.equal(run.cursor(), 1);
    assert.equal(run.status("action-1"), "UNSENT");
    assert.equal(run.status("action-0"), "COMPLETED");
    await run.step({ i: 1 }, fire);
  });
  assert.equal(effects, 2);
  const { digest, seal } = await sealFormal(o.id, o.freeze);
  assert.equal(seal.result, "COMPLETE");
  const { runClock } =
    await import("../../online/benchmark/measurement/formal/host/gate.ts");
  const time = runClock(verifyFormal(root, digest));
  assert(time.resumed);
  assert(time.wallMs !== null && time.wallMs >= 0);
  await assert.rejects(
    executeFormal(resume, "resume", async () => {}),
    /INACTIVE/,
  );
  const dest = path.join(repository, ".local/benchmark", id());
  t.after(() => fs.rmSync(dest, { recursive: true, force: true }));
  env(t, "BENCHMARK_DISABLE_TARGET", "1");
  env(t, "BENCHMARK_DISABLE_JUDGE", "1");
  assert.equal(exportFormal(root, dest, digest).digest, digest);
  assert.throws(() => verifyFormal(dest, hash), /SEAL_DIGEST/);
  fs.writeFileSync(
    path.join(
      dest,
      verifyFormal(dest, digest).checkpoints[0].state.sha256 + ".blob",
    ),
    "bad",
  );
  assert.throws(() => verifyFormal(dest, digest), /BLOB_CHANGED/);
});
test("Secretarial SSE, authenticated loopback, exact body, observer, provider usage and tool provenance", async (t) => {
  const wire = answer(true, go.model, true);
  const up = await fixture(t, (res) =>
    res.writeHead(200, { "content-type": "text/event-stream" }).end(wire),
  );
  const s = spec(up.endpoint),
    o = await create(t, s);
  const raw = body("今日").replace('{"model"', '{  "model"');
  const events: string[] = [];
  await executeFormal(o, "run", async (run) => {
    const c = await startFormalCapture({
      run,
      position: () => s.actions[0],
      assertWire: (v) => events.push(typeof v),
      onRequest: async (r) => {
        events.push(r.role);
        assert.equal(up.received.length, 0);
      },
      onAssistantToolCalls: (calls) => events.push(calls[0].name),
    });
    try {
      assert.equal((await post(c, raw, "bad")).http, 403);
      await run.step({ i: 0 }, async () => {
        const r = await post(c, raw);
        assert.equal(r.http, 200);
        assert.equal(r.raw, wire);
        return { state: "done" };
      });
      const [record] = c.capturesSince(0);
      assert.equal(record.liveBudget?.status, "WITHIN_FIXTURE");
      assert.equal(record.usage?.prompt_tokens, 25);
      assert.equal(record.servedModel, go.served);
      assert.deepEqual(events, ["object", "string", "main", "echo"]);
      assert.equal(up.received.length, 1);
      assert.equal(up.received[0].raw, raw);
      assert.equal(up.received[0].headers.authorization, undefined);
      assert.equal(
        up.received[0].headers["x-opencode-session"],
        "test-session",
      );
    } finally {
      await c.close();
    }
  });
  const frozen = await sealFormal(o.id, o.freeze);
  assert.equal(frozen.wire.size, 1);
  assert.equal(frozen.ids.size, 1);
});
function env(t: TestContext, key: string, value: string) {
  const old = process.env[key];
  process.env[key] = value;
  t.after(() => {
    if (old === undefined) delete process.env[key];
    else process.env[key] = old;
  });
}
test("native per-arm JSON path and no target fallback to judge", async (t) => {
  const up = await fixture(t);
  const s = spec(up.endpoint, "prokbot"),
    o = await create(t, s);
  await executeFormal(o, "run", async (run) => {
    const c = await startFormalCapture({
      run,
      position: () => s.actions[0],
      assertWire: () => {},
    });
    try {
      await run.step({ i: 0 }, async () => {
        const raw = JSON.stringify({
          ...JSON.parse(body()),
          stream: false,
          max_tokens: 16000,
          tools: [
            {
              type: "function",
              function: { name: "classify_auto_review_action" },
            },
          ],
        });
        assert.equal((await post(c, raw)).http, 200);
        assert.equal(c.capturesSince(0)[0].kind, "auto_review");
        assert.throws(
          () =>
            sendFormal(run, {
              query: "q",
              raw,
              session: "test",
              userAgent: "hermes",
              assertWire: () => {},
            }),
          /CHANNEL/,
        );
        return { state: "ok" };
      });
    } finally {
      await c.close();
    }
  });
  assert.equal(up.received.length, 1);
});
test("independent judge lane requires target off, single anonymous query and a fresh check per send", async (t) => {
  const up = await fixture(t);
  const s = spec(up.endpoint, "secretary", 2);
  s.purpose = "grade";
  await assert.rejects(prepareFormal({ current: () => s }), /DISABLED/);
  env(t, "BENCHMARK_DISABLE_TARGET", "1");
  const o = await create(t, s);
  await assert.rejects(
    executeFormal(o, "run", async (run) => {
      const ask = () =>
        sendFormal(run, {
          query: "ok",
          raw: body(),
          session: "agent",
          userAgent: "Hermes/1",
          assertWire: () => {},
        });
      await assert.rejects(
        startFormalCapture({
          run,
          position: () => s.actions[0],
          assertWire: () => {},
        }),
        /CHANNEL/,
      );
      await run.step({ i: 0 }, async () => {
        const r = await ask();
        assert(r.raw.toString().includes("[DONE]"));
        return { state: r.record.finish };
      });
      await run.step({ i: 1 }, async () => {
        s.plan.hashes.scorer = sha("reader-drift");
        await ask();
        return { state: null };
      });
    }),
    /FREEZE_DRIFT/,
  );
  assert.equal(up.received.length, 1);
  assert.equal(statusFormal(o.id).cursor, 1);
  assert.equal(statusFormal(o.id).wire[1].status, "UNSENT");
});
test("a repeated business slot cannot debit twice, including follow-ups under the same action", async (t) => {
  const up = await fixture(t);
  const s = spec(up.endpoint),
    o = await create(t, s);
  await assert.rejects(
    executeFormal(o, "run", async (run) => {
      const c = await startFormalCapture({
        run,
        position: () => s.actions[0],
        assertWire: () => {},
        requestKey: () => "slot",
      });
      try {
        await run.step({ i: 0 }, async () => {
          assert.equal((await post(c)).http, 200);
          assert.equal((await post(c, body("other"))).http, 409);
          assert.equal((await post(c)).http, 503);
          return { state: "should never commit" };
        });
      } finally {
        await c.close();
      }
    }),
    /WIRE_PENDING/,
  );
  assert.equal(up.received.length, 1);
  assert.equal(statusFormal(o.id).firstError?.reason, "FORMAL_WIRE_DUPLICATE");
});
for (const fault of [
  "route",
  "missing-cap",
  "duplicate-model",
  "observer-drift",
  "guard",
  "late-frame",
  "disconnect",
  "rate",
  "redirect",
  "disabled",
] as const)
  test(
    "formal fault " +
      fault +
      " stops, preserves first error and exports an incomplete prefix",
    async (t) => {
      const up = await fixture(t, (res) => {
        if (fault === "disconnect") {
          res.writeHead(200, { "content-type": "text/event-stream" });
          res.write("data: ");
          setTimeout(() => res.destroy(), 10);
          return;
        }
        if (fault === "rate") {
          res.writeHead(429, { "retry-after": "7" });
          res.end("provider");
          return;
        }
        if (fault === "redirect") {
          res.writeHead(307, { location: up.endpoint });
          res.end("provider");
          return;
        }
        const first = answer();
        res
          .writeHead(200, { "content-type": "text/event-stream" })
          .end(
            first.replaceAll(go.model, (model, index) =>
              index === first.lastIndexOf(go.model) ? "drift" : model,
            ),
          );
      });
      const s = spec(up.endpoint),
        o = await create(t, s);
      let error: string | undefined;
      await assert.rejects(
        executeFormal(o, "run", async (run) => {
          const c = await startFormalCapture({
            run,
            position: () => s.actions[0],
            assertWire: (x) => {
              if (fault === "guard" && typeof x === "string")
                throw Error("sensitive canary");
            },
            onRequest: async () => {
              if (fault === "observer-drift")
                s.plan.hashes.runtime = sha("runtime drift");
              if (fault === "disabled") env(t, "BENCHMARK_DISABLE_TARGET", "1");
            },
          });
          try {
            await run.step({ i: 0 }, async () => {
              const raw =
                fault === "route"
                  ? body().replace(go.model, "wrong")
                  : fault === "missing-cap"
                    ? body().replace(',"max_tokens":4096', "")
                    : fault === "duplicate-model"
                      ? body().replace(
                          '{"model"',
                          '{"mo\\u0064el":"wrong","model"',
                        )
                      : body();
              const r = await post(c, raw);
              assert.equal(r.http, 409);
              assert(!r.raw.includes("sensitive canary"));
              error = c.state().failures[0]?.error;
              if (fault === "rate")
                assert.equal(c.state().failures[0].retryAfter, "7");
              return { state: "should never commit" };
            });
          } finally {
            await c.close();
          }
        }),
        /WIRE_PENDING/,
      );
      assert.equal(
        up.received.length,
        ["late-frame", "disconnect", "rate", "redirect"].includes(fault)
          ? 1
          : 0,
      );
      const status = statusFormal(o.id);
      assert.equal(status.state, "FAILED");
      assert.equal(status.cursor, 0);
      assert(error);
      assert.equal(status.firstError?.reason, error);
      if (fault === "late-frame")
        assert.equal(error, "FORMAL_SERVICE_IDENTITY");
      if (fault === "rate") assert.equal(status.wire[0].status, "REJECTED");
      if (fault === "disconnect")
        assert.equal(status.wire[0].status, "UNKNOWN");
      await assert.rejects(
        executeFormal(
          { ...o, recover: async () => proof(0) },
          "resume",
          async () => {},
        ),
        /WRONG_MODE/,
      );
      await assert.rejects(sealFormal(o.id, o.freeze), /INCOMPLETE/);
      const { digest, seal } = await sealFormal(o.id, o.freeze, {
        incomplete: true,
      });
      assert.equal(seal.result, "INCOMPLETE");
      assert.equal(
        verifyFormal(formalRoot(o.id), digest).failure?.reason,
        error,
      );
    },
  );
test("explicit connection refusal is UNSENT, retry after frozen backoff only", async (t) => {
  const up = await fixture(t),
    port = (up.server.address() as { port: number }).port;
  await new Promise<void>((resolve) => up.server.close(() => resolve()));
  const s = spec(up.endpoint),
    o = await create(t, s);
  await executeFormal(o, "run", async (run) => {
    const c = await startFormalCapture({
      run,
      position: () => s.actions[0],
      assertWire: () => {},
    });
    const watch = setInterval(() => {
      if (run.refs.some((r) => r.source === "capture.unsent")) {
        clearInterval(watch);
        up.server.listen(port, "127.0.0.1");
      }
    }, 5);
    try {
      await run.step({ i: 0 }, async () => ({ state: (await post(c)).http }));
    } finally {
      clearInterval(watch);
      await c.close();
    }
  });
  assert.equal(up.received.length, 1);
  const evidence = await sealFormal(o.id, o.freeze);
  assert(evidence.refs.some((r) => r.source === "capture.unsent"));
  assert.equal([...evidence.wire.values()][0].status, "COMPLETED");
});
test("abrupt controller death after durable reservation cannot cause an effect replay", async (t) => {
  const s = spec(unused),
    o = await create(t, s);
  const module = new URL(
    "../../online/benchmark/measurement/formal/index.ts",
    import.meta.url,
  ).href;
  const code = `import {executeFormal} from "${module}";
    const current=()=>(${JSON.stringify(s)});
    await executeFormal({id:"${o.id}",freeze:"${o.freeze}",current},"run",async run=>{
      await run.step({i:0},async()=>process.exit(72));
    });`;
  const child = spawnSync(
    process.execPath,
    ["--import", "tsx", "--input-type=module", "-e", code],
    { cwd: repository, encoding: "utf8", timeout: 15000 },
  );
  assert.equal(child.status, 72, child.stderr);
  assert.equal(statusFormal(o.id).pending, "action-0");
  await assert.rejects(
    executeFormal({ ...o, recover: async () => proof(0) }, "resume", async () =>
      assert.fail(),
    ),
    /QUARANTINED/,
  );
  const { seal } = await sealFormal(o.id, o.freeze, {
    incomplete: true,
    recovery: proof(0, statusFormal(o.id).head.digest),
  });
  assert.equal(seal.result, "INCOMPLETE");
});
test("altered freeze, unexpected file, unclosed process and stale caller all fail closed", async (t) => {
  const s = spec(unused),
    o = await create(t, s),
    root = formalRoot(o.id);
  const attach = path.join(root, "extra");
  fs.writeFileSync(attach, "x");
  assert.throws(() => statusFormal(o.id), /UNKNOWN_MEMBER/);
  fs.unlinkSync(attach);
  const frozen = path.join(root, "frozen.json");
  const raw = fs.readFileSync(frozen);
  fs.writeFileSync(frozen, raw.toString().replace("R08", "X09"));
  await assert.rejects(
    executeFormal(o, "run", async () => {}),
    /FREEZE_DRIFT/,
  );
  fs.writeFileSync(frozen, raw);
  let late!: () => void;
  await assert.rejects(
    executeFormal(o, "run", async (run) => {
      late = run.own("worker");
    }),
    /STOP_UNCONFIRMED/,
  );
  assert.throws(late, /LEASE_LOST/);
  await assert.rejects(
    sealFormal(o.id, o.freeze, { incomplete: true }),
    /STOP_UNCONFIRMED/,
  );
});
test("wire parser checks all frames, terminal marker, role, disabled reasoning, duplicate JSON members", () => {
  const raw = answer();
  assert.deepEqual(parseResponse(raw, true).finish, "stop");
  assert.throws(
    () => parseResponse(raw.replace("data: [DONE]", ""), true),
    /INCOMPLETE_SSE/,
  );
  assert.throws(
    () =>
      parseResponse(
        raw.replace('reasoning_tokens":0', 'reasoning_tokens":2'),
        true,
        true,
      ),
    /UNEXPECTED_REASONING/,
  );
  assert.throws(
    () =>
      parseResponse(raw.replace('{"model"', '{"model":"other","model"'), true),
    /DUPLICATE_MEMBER/,
  );
});
test("identity must match the fixed account, endpoint, model and UTC date without persisting names", async () => {
  const { billingIdentity } =
    await import("../../online/benchmark/measurement/formal/authorization.ts");
  const ref = { key: "test.key", billing: "test.json" };
  const raw = {
    account: "account-label",
    workspace: "workspace-label",
    balance: "UNKNOWN",
    quota: "UNKNOWN",
    useBalance: "UNKNOWN",
    reason: "fixture",
    source: "operator",
    at,
    sameHermesGo: true,
    fundsConfirmed: true,
    endpoint: go.endpoint,
    model: go.model,
  };
  const auth = billingIdentity(ref, raw, hash);
  const { balance, quota, useBalance, reason, fundsConfirmed, ...identity } =
    raw;
  assert.deepEqual(auth, billingIdentity(ref, identity, hash));
  assert.deepEqual(
    auth,
    billingIdentity(
      ref,
      { ...raw, fundsConfirmed: false, reason: "", quota: "changed" },
      hash,
    ),
  );
  assert(!JSON.stringify(auth).includes("account-label"));
  assert(!JSON.stringify(auth).includes("test.key"));
  for (const invalid of [
    { at: "2999-01-01T00:00:00Z" },
    { sameHermesGo: false },
    { model: "other" },
    { endpoint: unused },
    { source: "" },
    { workspace: " UNKNOWN " },
    { account: "UNKNOWN" },
  ])
    assert.throws(
      () => billingIdentity(ref, { ...raw, ...invalid }, hash),
      /ACCOUNT_UNCONFIRMED/,
    );
  assert.notEqual(
    auth.identity,
    billingIdentity(ref, raw, sha("new-fake-key")).identity,
  );
  await assert.rejects(
    prepareFormal({ current: () => spec(unused), credential: ref }),
    /CREDENTIAL_MODE/,
  );
});
test("request identity reuse across independent business keys is caught before a second response is released", async (t) => {
  const wire = answer();
  const up = await fixture(t, (res) =>
    res.writeHead(200, { "content-type": "text/event-stream" }).end(wire),
  );
  const s = spec(up.endpoint),
    o = await create(t, s);
  await assert.rejects(
    executeFormal(o, "run", async (run) => {
      const c = await startFormalCapture({
        run,
        position: () => s.actions[0],
        assertWire: () => {},
      });
      try {
        await run.step({ i: 0 }, async () => {
          assert.equal((await post(c)).http, 200);
          assert.equal((await post(c, body("tool continuation"))).http, 409);
          return { state: null };
        });
      } finally {
        await c.close();
      }
    }),
    /WIRE_PENDING/,
  );
  assert.equal(up.received.length, 2);
  assert.equal(statusFormal(o.id).firstError?.reason, "FORMAL_RESPONSE_REPLAY");
});
test("interrupted owner requires an exact-prefix stop and effects witness for INCOMPLETE export only", async (t) => {
  const s = spec(unused),
    o = await create(t, s);
  await assert.rejects(
    executeFormal(o, "run", async (run) => {
      run.own("old");
    }),
    /STOP_UNCONFIRMED/,
  );
  const status = statusFormal(o.id);
  await assert.rejects(
    sealFormal(o.id, o.freeze, { incomplete: true, recovery: proof(0) }),
    /RECOVERY_PROOF/,
  );
  const sealed = await sealFormal(o.id, o.freeze, {
    incomplete: true,
    recovery: proof(0, status.head.digest),
  });
  assert.equal(sealed.seal.result, "INCOMPLETE");
  assert.deepEqual([...sealed.owners], ["old"]);
  await assert.rejects(
    executeFormal(o, "resume", async () => {}),
    /INACTIVE/,
  );
});
test("uncommitted tail cannot resume or become scored evidence, committed prefix stays inspectable offline", async (t) => {
  const s = spec(unused, "secretary", 2),
    o = await create(t, s);
  await executeFormal(o, "run", (run) =>
    run.step({ i: 0 }, async () => ({ state: "committed" })),
  );
  const name = sha("orphan") + ".blob";
  fs.writeFileSync(path.join(formalRoot(o.id), name), "orphan", {
    mode: 0o600,
  });
  await assert.rejects(
    executeFormal(o, "resume", async () => assert.fail()),
    /UNKNOWN_MEMBER/,
  );
  await assert.rejects(
    sealFormal(o.id, o.freeze, { incomplete: true }),
    /UNKNOWN_MEMBER/,
  );
  assert.throws(() => formalPrefix(o.id), /DOUBLE_DISABLE/);
  env(t, "BENCHMARK_DISABLE_TARGET", "1");
  env(t, "BENCHMARK_DISABLE_JUDGE", "1");
  const p = formalPrefix(o.id);
  assert.deepEqual(p.uncommitted, [name]);
  assert.equal(p.load(p.checkpoints[1].state).toString(), '"committed"');
  assert.throws(
    () => p.load({ sha256: sha("orphan"), bytes: 6, mediaType: "text/plain" }),
    /UNCOMMITTED/,
  );
});
test("work and reader share the confirmed Go account, reject reused key references or mixed batches", async () => {
  const { assertJudgePair } =
    await import("../../online/benchmark/measurement/formal/index.ts");
  const work = spec(unused),
    judge = spec(unused);
  work.route = judge.route = { kind: "go" };
  judge.purpose = "grade";
  const auth = {
    account: hash,
    identity: hash,
    receipt: hash,
    reference: hash,
    keyReference: hash,
    at,
  };
  const w = freezeFormal(work, auth);
  assert.throws(
    () => assertJudgePair(w, freezeFormal(judge, auth)),
    /JUDGE_PAIR/,
  );
  const other = { ...auth, keyReference: sha("reader") };
  assertJudgePair(w, freezeFormal(judge, other));
  judge.bindings.batch = sha("other");
  assert.throws(
    () => assertJudgePair(w, freezeFormal(judge, other)),
    /JUDGE_PAIR/,
  );
});

test("W01 a flowing SSE survives multiple idle periods and an explicit stop drains exactly one action", async (t) => {
  const wire = answer();
  const up = await fixture(t, (res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    let i = 0;
    const send = () => {
      if (i === 7) {
        res.end(wire.slice(i));
        return;
      }
      res.write(wire.slice(i, i + 1));
      i++;
      setTimeout(send, 90);
    };
    send();
  });
  const s = spec(up.endpoint, "secretary", 2);
  s.idleMs = 380;
  const o = await create(t, s);
  let pulses = 0;
  const start = performance.now();
  await executeFormal(o, "run", async (run) => {
    const c = await startFormalCapture({
      run,
      position: () => s.actions[0],
      assertWire: () => {},
      onProgress: (active) => {
        assert(Object.isFrozen(active));
        assert.equal(active.sequence, 1);
        assert.equal(active.seq, 1);
        assert(active.kind);
        pulses++;
        if (pulses === 5) stopFormal(o.id);
      },
    });
    try {
      await run.step({ i: 0 }, async () => {
        assert.equal((await post(c)).http, 200);
        return { state: "done" };
      });
      assert(run.stopping());
    } finally {
      await c.close();
    }
  });
  assert(performance.now() - start > s.idleMs);
  assert(pulses >= 10);
  assert.equal(up.received.length, 1);
  const h = statusFormal(o.id);
  assert.equal(h.state, "PAUSED");
  assert.equal(h.cursor, 1);
  assert.equal(h.wire[0].status, "COMPLETED");
  await executeFormal(
    { ...o, recover: async () => proof(1, h.head.digest) },
    "resume",
    async (run) => {
      assert(!run.stopping());
      await run.step({ i: 1 }, async () => ({ state: "resumed" }));
    },
  );
  const v = await sealFormal(o.id, o.freeze);
  assert.equal(v.starts, 2);
  assert.equal(v.wire.size, 1);
  assert.equal(v.seal.result, "COMPLETE");
});
test("W01 a stalled HTTP 200 prefix retains bytes, an unknown reservation and ownership until separate incomplete sealing", async (t) => {
  const partial = 'data: {"unfinished":true}';
  const up = await fixture(t, (res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write(partial);
  });
  const s = spec(up.endpoint);
  s.idleMs = 350;
  const o = await create(t, s);
  await assert.rejects(
    executeFormal(o, "run", async (run) => {
      const c = await startFormalCapture({
        run,
        position: () => s.actions[0],
        assertWire: () => {},
        onProgress: () => {},
      });
      run.own("fixture-only");
      try {
        await run.step({ i: 0 }, async () => {
          assert.equal((await post(c)).http, 409);
          return { state: "not committed" };
        });
      } finally {
        await c.close();
      }
    }),
    /WIRE_PENDING/,
  );
  const h = statusFormal(o.id);
  assert.deepEqual(h.owners, ["fixture-only"]);
  assert.equal(h.wire[0].status, "UNKNOWN");
  assert.equal(h.state, "FAILED");
  assert.equal(up.received.length, 1);
  await assert.rejects(
    sealFormal(o.id, o.freeze, { incomplete: true }),
    /STOP_UNCONFIRMED/,
  );
  await assert.rejects(
    executeFormal(
      { ...o, recover: async () => proof(0, h.head.digest) },
      "resume",
      async () => {},
    ),
    /WRONG_MODE/,
  );
  const root = formalRoot(o.id);
  const v = await sealFormal(o.id, o.freeze, {
    incomplete: true,
    recovery: proof(0, h.head.digest),
  });
  const prefix = v.refs.find((r) => r.source === "capture.partial-response");
  assert(prefix && "value" in prefix.content);
  assert.equal(v.load(prefix.content.value).toString(), partial);
  assert.equal(v.seal.result, "INCOMPLETE");
  assert.equal(verifyFormal(root, v.digest).head.digest, h.head.digest);
  assert.equal(v.failure?.reason, h.firstError?.reason);
  assert.deepEqual([...v.owners], ["fixture-only"]);
  assert.equal(up.received.length, 1);
});
