// Run only on stdin of the verified Host image. Model settings live in a
// new tmpfs. The capture function replaces fetch, never the model serializer.
import { Models } from "./server/models.mjs";
import { loadModelConfig } from "./runtime/config.mjs";
import { createLocalClassifier } from "./runtime/host-auto-review.mjs";
import { createInference } from "./runtime/host-extensions.mjs";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
const hash = (x) => createHash("sha256").update(x).digest("hex");
const model = "deepseek-v4.1-flash",
  revised = process.argv[2] === "native-budget-v1";
const source = {};
for (const file of [
  "runtime/config.mjs",
  "runtime/host-auto-review.mjs",
  "runtime/host-extensions.mjs",
  "runtime/openai-chat.mjs",
  "runtime/model-session.mjs",
  "runtime/model-routing.mjs",
  "server/models.mjs",
  ...(revised ? ["LICENSE"] : []),
])
  source[file] = hash(await readFile(file));
const arms = [];
for (const efforts of [
  ["none", "low", "high", "max"],
  ["none"],
  ["none", "minimal"],
  ["none", "medium"],
]) {
  const manager = new Models("/tmp");
  const saved = await manager.save({
    version: 1,
    migrateLegacyRouting: true,
    providers: [
      {
        id: "deepseek",
        name: "Loopback",
        apiFormat: "openai",
        baseUrl: "http://127.0.0.1:1234/v1",
        apiKey: "local-fixture",
      },
    ],
    profiles: [
      {
        id: "work",
        name: "Fixture",
        providerId: "deepseek",
        model,
        efforts,
        contextWindowTokens: 128000,
        summaryThresholdTokens: 87040,
        ...(revised ? { maxOutputTokens: 4096 } : {}),
      },
    ],
    defaultRoute: { profileId: "work", effort: "none", fallbacks: [] },
    botRoutes: {},
  });
  const config = await loadModelConfig({
    env: { GROKBOT_MODEL_ENV: "/tmp/model.env" },
  });
  const p = config.modelRouting.profiles[0];
  assert.deepEqual(p, saved.profiles[0]);
  assert.equal(config.modelRouting.defaultRoute.effort, "none");
  const wire = [];
  const fetchImpl = async (url, req) => {
    assert.equal(url, "http://127.0.0.1:1234/v1/chat/completions");
    const body = JSON.parse(req.body);
    wire.push({
      stream: body.stream,
      effort: body.reasoning_effort ?? null,
      thinking: body.thinking?.type ?? null,
      cap: body.max_tokens ?? body.max_completion_tokens ?? null,
      sha256: hash(req.body),
    });
    const msg = {
      id: "fake",
      model,
      choices: [
        {
          index: 0,
          finish_reason: "stop",
          delta: { content: "ok" },
          message: {
            tool_calls: [
              {
                function: {
                  name: "classify",
                  arguments: '{"decision":"ALLOW"}',
                },
              },
            ],
          },
        },
      ],
      usage: { prompt_tokens: 64, completion_tokens: 1, total_tokens: 65 },
    };
    return body.stream
      ? new Response("data: " + JSON.stringify(msg) + "\n\ndata: [DONE]\n\n", {
          headers: { "content-type": "text/event-stream" },
        })
      : Response.json(msg);
  };
  const library = {
    ConnectError: Error,
    ActionRequiredError: Error,
    NonRetriableError: Error,
    Code: { ResourceExhausted: 8, Unavailable: 14, Internal: 13 },
    CLASSIFY_SAND_AUTO_REVIEW_ACTION_TOOL: {
      type: "function",
      function: {
        name: "classify",
        parameters: { required: ["decision"], properties: { decision: {} } },
      },
    },
    SAND_AUTO_REVIEW_CLASSIFIER_SYSTEM_PROMPT: "test",
    SmartModeClassifierResult: class {},
  };
  await createLocalClassifier(config, library, { fetchImpl }).execute(
    {},
    { target: { action: "read" } },
  );
  for (const isSummarizationSession of [false, true]) {
    const s = createInference(
      config,
      library,
      {},
      { fetchImpl },
    ).port.createSession(() => {}, { isSummarizationSession });
    const r = s
      .getExecutor([{ role: "user", content: "fixture" }])
      .stream({}, "test", []);
    for await (const chunk of r.fullStream) {
    }
    await r.response;
  }
  arms.push({
    efforts: p.efforts,
    window: p.contextWindowTokens,
    threshold: p.summaryThresholdTokens,
    route: config.modelRouting.defaultRoute.effort,
    wire,
  });
}
for (const [i, { wire, route, window, threshold }] of arms.entries()) {
  const approval = ["low", null, "minimal", "medium"][i];
  assert.equal(route, "none");
  assert.equal(window, 128000);
  assert.equal(threshold, 87040);
  assert.equal(wire.length, 3);
  for (const [n, r] of wire.entries()) {
    assert.equal(r.stream, n !== 0);
    assert.equal(r.cap, n === 0 ? 16000 : revised ? 4096 : null);
    assert.equal(r.effort, n === 0 ? approval : "none");
    assert.equal(r.thinking, n === 0 ? approval && "enabled" : "disabled");
  }
}
console.log(JSON.stringify({ source, arms }));
