import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { repository, sha } from "../../online/benchmark/io.ts";
import {
  directEndpoint,
  type WorkCapability,
} from "../../online/benchmark/operator/comparison.ts";
import { deepSeekGateway } from "../../online/benchmark/operator/deepseek.ts";
import {
  load,
  openSeal,
  rootFor,
} from "../../online/benchmark/operator/files.ts";

const local = path.join(repository, ".local");
fs.mkdirSync(local, { recursive: true, mode: 0o700 });
const root = fs.mkdtempSync(path.join(local, "c-lifecycle-"));
const env = {
  PATH: process.env.PATH,
  TMPDIR: root,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_SYSTEM: "/dev/null",
  LANG: "C",
};
const signal = () => new AbortController().signal;
const newRoot = (label: string) => fs.mkdtempSync(path.join(root, label + "-"));
const done = "data: [DONE]\n\n";
const firstFrame =
  'data: {"model":"deepseek-flash","choices":[{"index":0,"delta":{"content":"local"},"finish_reason":null}]}\n\n';
const finish =
  'data: {"model":"deepseek-flash","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n';

async function server(onWork: (res: http.ServerResponse, n: number) => void) {
  const wires: { body: unknown; authorization?: string }[] = [];
  const mock = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const b of req) chunks.push(b);
    assert.equal(req.url, "/chat/completions");
    wires.push({
      body: JSON.parse(Buffer.concat(chunks).toString()),
      authorization: req.headers.authorization,
    });
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    onWork(res, wires.length);
  });
  mock.listen(0, "127.0.0.1");
  await once(mock, "listening");
  return {
    wires,
    url: `http://127.0.0.1:${(mock.address() as import("node:net").AddressInfo).port}/chat/completions`,
    async close() {
      const stopped = once(mock, "close");
      mock.close();
      mock.closeAllConnections();
      await stopped;
    },
  };
}
const spec = (url: string) => ({
  maxWireBytes: 524288,
  config: {
    workload: "deepseek-rehearsal",
    comparison: {
      phase: "formal",
      rehearsalEndpoint: url,
      release: { returnedModel: "deepseek-flash" },
      roles: {
        main: {
          effort: "low",
          tools: [],
          temperature: null,
          allocations: [1, 1],
        },
      },
    },
  },
});
const request = (cap: WorkCapability, text: string) =>
  fetch(cap.baseUrl + "/chat/completions", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + cap.token,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "deepseek-flash",
      messages: [{ role: "user", content: text }],
      stream: true,
      max_tokens: 4096,
      thinking: { type: "enabled" },
      reasoning_effort: "low",
    }),
  });
const fixtures = "test_case/offline/benchmark/fixtures/";

// A broken implementation really tries to resend here; the provider count
// proves the upstream invariant, not merely the presence of a marker.
async function reopened(dir: string, m: ReturnType<typeof spec>) {
  const gate = await deepSeekGateway(dir, m, signal());
  try {
    gate.begin(1, []);
    await (await request(gate.roles.main, "unexpected restart send")).text();
  } finally {
    await gate.close();
  }
}

test("durable broker refusal survives a reopen; unrelated fresh roots still dispatch", async () => {
  const p = await server((res) => res.end(firstFrame + finish + done));
  try {
    const run = newRoot("refuse");
    const gate = await deepSeekGateway(run, spec(p.url), signal());
    gate.begin(1, []);
    gate.refuse("first local refusal");
    gate.refuse("later refusal must not overwrite");
    await gate.close();
    const closed = path.join(run, "dispatch-closed.json");
    const original = fs.readFileSync(closed);
    await assert.rejects(reopened(run, spec(p.url)), /dispatch/i);
    assert.equal(p.wires.length, 0);
    assert.deepEqual(fs.readFileSync(closed), original);
    assert.equal(load(closed).reason, "first local refusal");
    const fresh = await deepSeekGateway(
      newRoot("fresh"),
      spec(p.url),
      signal(),
    );
    try {
      fresh.begin(1, []);
      assert.match(
        await (await request(fresh.roles.main, "fresh")).text(),
        /\[DONE\]/,
      );
      await fresh.end(1);
      assert.equal(p.wires.length, 1);
    } finally {
      await fresh.close();
    }
  } finally {
    await p.close();
  }
});

test("broker ownership is exclusive and ambiguous artifacts alone are non-resumable", async () => {
  const p = await server((res) => res.end(firstFrame + finish + done));
  try {
    const m = spec(p.url),
      run = newRoot("exclusion");
    const contenders = await Promise.allSettled([
      deepSeekGateway(run, m, signal()),
      deepSeekGateway(run, m, signal()),
    ]);
    try {
      assert.equal(
        contenders.filter((r) => r.status === "fulfilled").length,
        1,
      );
    } finally {
      for (const r of contenders)
        if (r.status === "fulfilled") await r.value.close();
    }
    for (const name of [
      "dispatch-closed.json",
      "dispatch-closed.json." + randomUUID(),
      "transport/only.wire",
      "transport/partial.request.json." + randomUUID(),
      "epochs/1.opened.json",
      "epochs/1.json",
    ]) {
      const old = newRoot("ambiguous"),
        evidence = path.join(old, name);
      fs.mkdirSync(path.dirname(evidence), { recursive: true, mode: 0o700 });
      fs.writeFileSync(evidence, "incomplete bytes", { mode: 0o600 });
      await assert.rejects(reopened(old, m), /dispatch/i, name);
      assert.equal(fs.readFileSync(evidence, "utf8"), "incomplete bytes");
    }
    assert.equal(p.wires.length, 0);
  } finally {
    await p.close();
  }
});

test("work capabilities remain disarmed while execution admission is pending", async () => {
  const p = await server((res) => res.end(firstFrame + finish + done));
  const m = spec(p.url);
  m.config.workload = "deepseek";
  const actualFetch = globalThis.fetch;
  let entered!: () => void, release!: () => void;
  const waiting = new Promise<void>((r) => {
    entered = r;
  });
  const released = new Promise<void>((r) => {
    release = r;
  });
  let committed = false;
  globalThis.fetch = (url, init) => {
    if (url === directEndpoint) return actualFetch(p.url, init);
    if (typeof url === "string" && url.startsWith("http://127.0.0.1:"))
      return actualFetch(url, init);
    throw Error("unexpected lifecycle test network route");
  };
  try {
    const gate = await deepSeekGateway(
      newRoot("unarmed"),
      m,
      signal(),
      "dummy",
      async (assertHealthy) => {
        entered();
        await released;
        assertHealthy();
        committed = true;
      },
    );
    const admission = gate.admit();
    try {
      await waiting;
      assert.throws(() => gate.begin(1, []), /durable execution claim/);
      assert.equal(
        (await request(gate.roles.main, "startup work")).status,
        409,
      );
      assert.match(gate.firstFailure ?? "", /during local preflight/);
    } finally {
      release();
      await assert.rejects(admission, /during local preflight/);
      await gate.close();
    }
    assert.equal(committed, false);
    assert.equal(p.wires.length, 0);
  } finally {
    globalThis.fetch = actualFetch;
    await p.close();
  }
});

test(
  "broker crash preserves a settled prefix and never resends an outstanding reservation",
  { timeout: 15000 },
  async () => {
    const p = await server((res, n) =>
      n === 2 ? res.write(firstFrame) : res.end(firstFrame + finish + done),
    );
    const run = newRoot("crashed");
    const input = path.join(root, "broker.json");
    fs.writeFileSync(input, JSON.stringify(spec(p.url)), { mode: 0o600 });
    const child = spawn(
      process.execPath,
      ["--import", "tsx", fixtures + "c-lifecycle-broker.ts", run, input],
      { cwd: repository, env, stdio: ["ignore", "ignore", "inherit", "ipc"] },
    );
    const stopped = once(child, "close");
    const message = () =>
      Promise.race([
        once(child, "message").then(([v]) => v),
        stopped.then(([code]) => {
          throw Error("broker exited: " + code);
        }),
      ]);
    const rpc = async (data: object) => {
      const ack = message();
      child.send(data);
      assert.equal(await ack, "ok");
    };
    try {
      const cap = (await message()) as WorkCapability;
      await assert.rejects(
        deepSeekGateway(run, spec(p.url), signal()),
        /dispatch/i,
      );
      await rpc({ begin: 1 });
      assert.match(
        await (await request(cap, "settled prefix")).text(),
        /\[DONE\]/,
      );
      await rpc({ end: 1 });
      await rpc({ begin: 2 });
      const hanging = await request(cap, "outstanding request");
      assert.equal(hanging.status, 200);
      assert.equal(p.wires.length, 2);
      child.kill("SIGKILL");
      assert.deepEqual(await stopped, [null, "SIGKILL"]);
      const tr = path.join(run, "transport");
      const check = () =>
        fs
          .readdirSync(tr)
          .sort()
          .map((f) => [f, sha(fs.readFileSync(path.join(tr, f)))]);
      const before = check();
      assert.equal(
        before.filter(([f]) => f.endsWith(".request.json")).length,
        2,
      );
      assert.equal(
        before.filter(([f]) => f.endsWith(".response.json")).length,
        1,
      );
      assert.equal(load(path.join(run, "epochs/1.json")).sequence, 1);
      assert.equal(
        openSeal(path.join(run, "epochs/2.opened.json")).sequence,
        2,
      );
      assert.equal(fs.existsSync(path.join(run, "epochs/2.json")), false);
      assert.equal(
        fs.existsSync(path.join(run, "dispatch-closed.json")),
        false,
      );
      await assert.rejects(reopened(run, spec(p.url)), /dispatch/i);
      assert.deepEqual(check(), before);
      assert.equal(p.wires.length, 2);
    } finally {
      if (child.exitCode === null && child.signalCode === null)
        child.kill("SIGKILL");
      await stopped;
      await p.close();
    }
  },
);

async function cli(
  label: string,
  args: string[],
  additions: Record<string, string>,
) {
  const child = spawn(
    process.execPath,
    [
      "--import",
      "tsx",
      "--import",
      "./" + fixtures + "c-lifecycle-preload.ts",
      "test_case/online/benchmark/cli.ts",
      ...args,
    ],
    {
      cwd: repository,
      env: { ...env, ...additions },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let stdout = "",
    stderr = "";
  child.stdout.on("data", (b) => {
    stdout += b;
  });
  child.stderr.on("data", (b) => {
    stderr += b;
  });
  const [code] = await once(child, "close");
  fs.writeFileSync(
    path.join(root, label + ".log"),
    JSON.stringify({ args, stdout, stderr, code }),
    { mode: 0o600 },
  );
  return {
    code,
    stdout,
    stderr,
    run: /^Run ([a-f0-9-]{36}) → /m.exec(stderr)?.[1],
  };
}

test(
  "one live freeze survives local preflight failures, then owns its first uncertain send",
  { skip: process.platform !== "darwin", timeout: 90000 },
  async () => {
    // Use the pinned Secretary route. The preload interposes controller fetch to
    // the bound local server and injects one local worker-launch error on request.
    let observedClaim: unknown;
    let firstSend!: () => void;
    const sending = new Promise<void>((r) => {
      firstSend = r;
    });
    let pending: http.ServerResponse | undefined;
    const p = await server((res) => {
      observedClaim = fs.existsSync(claimFile) ? load(claimFile) : null;
      pending = res;
      res.write(firstFrame);
      firstSend();
    });
    const account = newRoot("account"),
      key = path.join(root, "dummy.env"),
      file = path.join(root, "live-smoke.json");
    let claimFile: string;
    const settings = {
      BENCHMARK_OPERATOR_ACCOUNT: account,
      BENCHMARK_C_TEST_LOOPBACK: p.url,
    };
    try {
      fs.writeFileSync(key, "DEEPSEEK_API_KEY=c-lifecycle-dummy-key\n", {
        mode: 0o600,
      });
      const base = load(
        path.join(repository, "examples/secretary-questions-v2.json"),
      );
      const tools = [
        "scope_import",
        "scope_query",
        "task_propose",
        "task_query",
        "task_control",
        "memory_search",
        "memory_read",
        "memory_propose_change",
        "schedule_wakeup",
        "cancel_wakeup",
        "MasterInteract",
      ];
      const role = (tools: string[], allocations: number[]) => ({
        effort: "low",
        temperature: null,
        tools,
        allocations,
      });
      fs.writeFileSync(
        file,
        JSON.stringify({
          ...base,
          workload: "deepseek",
          timeline: base.timeline.slice(0, 2),
          timeoutSeconds: 900,
          maxJudgeCalls: 0,
          workloadCallsPerEvent: 12,
          billingPolicy: "record-only",
          cohort: "c-lifecycle-smoke",
          controlSuite: {
            ...base.controlSuite,
            path: path.join(
              repository,
              "examples/secretary-atomic-controls.json",
            ),
          },
          comparison: {
            phase: "smoke",
            boundary: "secretary-reopen",
            roles: { main: role(tools, [6, 6]), task: role([], [0, 0]) },
            release: {
              model: "synthetic-release",
              returnedModel: "deepseek-flash",
              checkedAt: "2026-11-28T00:00:00.000Z",
              source: "https://api-docs.deepseek.com/quick_start/pricing",
            },
            tariff: null,
          },
        }),
        { mode: 0o600 },
      );
      const frozenBytes = fs.readFileSync(file);
      const freeze = await cli(
        "freeze",
        ["freeze", "--config", file],
        settings,
      );
      assert.equal(freeze.code, 0, freeze.stderr);
      const { digest } = JSON.parse(freeze.stdout);
      claimFile = path.join(account, "claims", digest + ".json");
      const args = ["evaluate", "--config", file, "--approval", digest];
      const credentials = {
        ...settings,
        SECRETARY_BENCHMARK_DEEPSEEK_FILE: key,
      };
      const absent = await cli("missing-credential", args, settings);
      assert.notEqual(absent.code, 0);
      assert.match(absent.stderr, /protected deepseek credential/);
      assert.equal(p.wires.length, 0);
      assert.equal(
        fs.existsSync(claimFile),
        false,
        "missing key must not consume a freeze",
      );
      const startup = await cli("startup-failure", args, {
        ...credentials,
        BENCHMARK_C_TEST_FAIL_NATIVE_START: "1",
      });
      assert.notEqual(startup.code, 0);
      assert.match(startup.stderr, /TEST_NATIVE_LAUNCH_FAILED/);
      assert.equal(p.wires.length, 0);
      assert.equal(
        fs.existsSync(claimFile),
        false,
        "a preflight that cannot send must not consume a freeze",
      );
      assert.deepEqual(fs.readFileSync(file), frozenBytes);
      const again = await cli(
        "same-freeze",
        ["freeze", "--config", file],
        settings,
      );
      assert.equal(JSON.parse(again.stdout).digest, digest);

      const a = cli("concurrent-a", args, credentials),
        b = cli("concurrent-b", args, credentials);
      try {
        await Promise.race([
          sending,
          Promise.all([a, b]).then((r) => {
            throw Error(r.map((q) => q.stderr).join("\n"));
          }),
        ]);
        const loser = await Promise.race([a, b]);
        assert.notEqual(loser.code, 0);
        assert.match(
          loser.stderr,
          /already has a target execution|CONTROLLER_BUSY/,
        );
        assert.equal(p.wires.length, 1);
        assert.equal(p.wires[0].authorization, "Bearer c-lifecycle-dummy-key");
        assert.ok(
          observedClaim &&
            (observedClaim as { digest: string }).digest === digest,
          "claim must be visible when the first upstream sees work",
        );
      } finally {
        pending?.destroy();
      }
      const results = await Promise.all([a, b]);
      const claimBytes = fs.readFileSync(claimFile);
      const winner = results.find((r) => r.run === load(claimFile).run);
      assert.ok(winner?.run);
      assert.notEqual(winner.code, 0);
      const winnerRoot = rootFor(winner.run);
      assert.equal(
        openSeal(path.join(winnerRoot, "execution.json")).partial,
        true,
      );
      assert.ok(fs.existsSync(path.join(winnerRoot, "dispatch-closed.json")));
      const retry = await cli("after-uncertain-send", args, credentials);
      assert.notEqual(retry.code, 0);
      assert.match(retry.stderr, /already has a target execution/);
      assert.deepEqual(fs.readFileSync(claimFile), claimBytes);
      assert.equal(p.wires.length, 1);
    } finally {
      await p.close();
    }
  },
);

test.after(() => process.stderr.write(`C lifecycle receipts: ${root}\n`));
