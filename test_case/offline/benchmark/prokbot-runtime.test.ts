import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import readline from "node:readline";
import { repository, writeJSON } from "../../online/benchmark/io.ts";
import {
  assertBoxIdentityMatches,
  assertDockerPrerequisites,
  assertProjectNameSafe,
  PROKBOT_BOX_CONFIG_DIGEST,
  PROKBOT_BOX_LOCAL_TAG,
  PROKBOT_BOX_MANIFEST_DIGEST,
  PROKBOT_EVENT4_SLOT_ALLOCATION,
  PROKBOT_FROZEN_HARNESS_SETTINGS,
  PROKBOT_HOST_ARCHIVE_SHA256,
  PROKBOT_HOST_ARCHIVE_VERSION,
  PROKBOT_HOST_IMAGE_TAG,
  PROKBOT_RUNTIME_SCHEMA,
  PROKBOT_SCOPED_MEMORY_SUBPATHS,
  PROKBOT_UPSTREAM_COMMIT,
  PROKBOT_UPSTREAM_LICENSE,
  PROKBOT_UPSTREAM_REPO,
  validateBrokerRouteConfig,
  validateExecutorMounts,
  type EffectiveMountEntry,
} from "../../online/benchmark/prokbot/pin.ts";
import {
  verifySnapshotAgainstManifest,
  type ProkBotBuildManifest,
  type ProkBotEnvironmentSnapshot,
} from "../../online/benchmark/prokbot/install.ts";
import { resolveProkBotExecutor } from "../../online/benchmark/prokbot/guest.ts";
import {
  cleanupProkBotProject,
  inspectProkBotResources,
  ProkBotRuntimeSession,
} from "../../online/benchmark/prokbot/runtime.ts";
import {
  normalizePairingCode,
  pairDesktopDevice,
  ProkBotAdminClient,
  ProkBotGatewayClient,
  verifyPairedDevice,
} from "../../online/benchmark/prokbot/gateway.ts";
import {
  buildDeepSeekTextSse,
  classifyProkBotRequestRole,
  startProkBotBroker,
} from "../../online/benchmark/prokbot/broker.ts";

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), prefix));
}

function makeValidMounts(project: string): EffectiveMountEntry[] {
  return [
    {
      type: "volume",
      source: `${project}_box-home`,
      destination: "/home/box",
      readOnly: false,
      subpath: null,
    },
    {
      type: "volume",
      source: `${project}_box-workspace`,
      destination: "/workspace",
      readOnly: false,
      subpath: null,
    },
    ...PROKBOT_SCOPED_MEMORY_SUBPATHS.map((entry) => ({
      type: "volume",
      source: `${project}_host-data`,
      destination: entry.target,
      readOnly: true,
      subpath: entry.subpath,
    })),
  ];
}

function makeValidSnapshot(): ProkBotEnvironmentSnapshot {
  const hostImageId = "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const nodeId = "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
  const busyboxId = "sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc";
  const licenseSha = "1".repeat(64);
  const manifestSha = "2".repeat(64);
  const provSha = "3".repeat(64);

  const savedManifest: ProkBotBuildManifest = {
    schema: PROKBOT_RUNTIME_SCHEMA,
    builtAt: "2026-11-28T00:00:00.000Z",
    cacheDir: "/home/user/prokbot-cache",
    hostArch: "aarch64",
    upstream: {
      repo: PROKBOT_UPSTREAM_REPO,
      commit: PROKBOT_UPSTREAM_COMMIT,
      licenseSpdx: PROKBOT_UPSTREAM_LICENSE,
      licenseSha256: licenseSha,
      manifestSha256: manifestSha,
      archiveVersion: PROKBOT_HOST_ARCHIVE_VERSION,
      archiveSha256: PROKBOT_HOST_ARCHIVE_SHA256,
      hostLibraryProvenanceSha256: provSha,
    },
    images: {
      hostTag: PROKBOT_HOST_IMAGE_TAG,
      hostImageId,
      hostArch: "arm64",
      hostSizeBytes: 150_000_000,
      boxTag: PROKBOT_BOX_LOCAL_TAG,
      boxImageId: PROKBOT_BOX_MANIFEST_DIGEST,
      boxArch: "amd64",
      boxSizeBytes: 2_069_000_000,
      boxManifestDigest: PROKBOT_BOX_MANIFEST_DIGEST,
      boxConfigDigest: PROKBOT_BOX_CONFIG_DIGEST,
      baseImages: {
        nodeBookwormSlimId: nodeId,
        busyboxId,
      },
    },
  };

  return {
    cacheDir: "/home/user/prokbot-cache",
    manifestPath: "/home/user/prokbot-cache/prokbot-runtime-manifest.json",
    savedManifest,
    hostArch: "aarch64",
    hostKernel: "6.8.0-147-generic",
    docker: { engineVersion: "29.1.3", apiVersion: "1.52", composeVersion: "2.40.3" },
    disk: { totalBytes: 32e9, usedBytes: 12e9, availableBytes: 20e9 },
    repoHead: PROKBOT_UPSTREAM_COMMIT,
    licenseOk: true,
    licenseSha256: licenseSha,
    manifestOk: true,
    manifestSha256: manifestSha,
    manifestError: null,
    archiveSha256: PROKBOT_HOST_ARCHIVE_SHA256,
    hostImage: {
      id: hostImageId,
      arch: "arm64",
      os: "linux",
      size: 150_000_000,
      internalHostVersion: PROKBOT_HOST_ARCHIVE_VERSION,
      hostLibraryProvenanceSha256: provSha,
    },
    boxImage: {
      id: PROKBOT_BOX_MANIFEST_DIGEST,
      arch: "amd64",
      os: "linux",
      size: 2_069_000_000,
    },
    nodeImage: { id: nodeId, arch: "arm64", os: "linux", size: 349_000_000 },
    busyboxImage: { id: busyboxId, arch: "amd64", os: "linux", size: 6_700_000 },
    rosettaRegistered: true,
    qemuAmd64Registered: true,
    boxProbeArch: "x86_64",
    boxProbeGrepOk: true,
    boxProbeNodeVersion: "v22.23.3",
  };
}

test("ProkBot pins, Docker >=26/Compose >=2.26 checks, frozen settings, and narrow executor mount validator", () => {
  // Docker version gates
  assertDockerPrerequisites({ engineVersion: "26.0.0", apiVersion: "1.45", composeVersion: "2.26.0" });
  assertDockerPrerequisites({ engineVersion: "29.1.3", apiVersion: "1.52", composeVersion: "v2.40.3+ds1" });
  assert.throws(
    () => assertDockerPrerequisites({ engineVersion: "25.0.5", apiVersion: "1.45", composeVersion: "2.26.0" }),
    /PROKBOT_DOCKER_ENGINE_TOO_OLD/,
  );
  assert.throws(
    () => assertDockerPrerequisites({ engineVersion: "26.0.0", apiVersion: "1.44", composeVersion: "2.26.0" }),
    /PROKBOT_DOCKER_API_TOO_OLD/,
  );
  assert.throws(
    () => assertDockerPrerequisites({ engineVersion: "26.0.0", apiVersion: "1.45", composeVersion: "2.25.9" }),
    /PROKBOT_COMPOSE_TOO_OLD/,
  );

  // Box identity pins
  assertBoxIdentityMatches(PROKBOT_BOX_MANIFEST_DIGEST);
  assertBoxIdentityMatches(PROKBOT_BOX_CONFIG_DIGEST);
  assert.throws(() => assertBoxIdentityMatches("sha256:0000"), /PROKBOT_BOX_IDENTITY_MISMATCH/);

  // Project name validation
  assert.equal(assertProjectNameSafe("prokb-smoke01"), "prokb-smoke01");
  assert.throws(() => assertProjectNameSafe("ProkB_Upper"), /PROKBOT_INVALID_PROJECT_NAME/);
  assert.throws(() => assertProjectNameSafe("../escape"), /PROKBOT_INVALID_PROJECT_NAME/);

  // Frozen non-default harness policy & event-4 8-slot allocation
  assert.equal(PROKBOT_FROZEN_HARNESS_SETTINGS.dreaming, true);
  assert.equal(PROKBOT_FROZEN_HARNESS_SETTINGS.browserUse, false);
  assert.equal(PROKBOT_FROZEN_HARNESS_SETTINGS.macComputer, false);
  assert.equal(PROKBOT_FROZEN_HARNESS_SETTINGS.teachTask, false);
  const allocSum =
    PROKBOT_EVENT4_SLOT_ALLOCATION.ordinaryTurnsAndTools +
    PROKBOT_EVENT4_SLOT_ALLOCATION.postTurnMemoryExtraction +
    PROKBOT_EVENT4_SLOT_ALLOCATION.autoReview +
    PROKBOT_EVENT4_SLOT_ALLOCATION.boundaryManualCompaction +
    PROKBOT_EVENT4_SLOT_ALLOCATION.dreamingConsolidationIfTriggered;
  assert.equal(allocSum, PROKBOT_EVENT4_SLOT_ALLOCATION.eventCeiling);
  assert.equal(PROKBOT_EVENT4_SLOT_ALLOCATION.unusedSlotsGrantExtraBudget, false);

  // Executor mount validator
  const project = "prokb-mountcheck";
  const valid = validateExecutorMounts(project, makeValidMounts(project));
  assert.equal(valid.verifiedSubpaths.length, 5);

  // Reject whole host-data mount (no subpath)
  const wholeHostData = makeValidMounts(project);
  wholeHostData[2] = { ...wholeHostData[2], subpath: null };
  assert.throws(
    () => validateExecutorMounts(project, wholeHostData),
    /PROKBOT_WHOLE_OR_WRONG_HOST_DATA_SUBPATH/,
  );

  // Reject writable host-data subpath
  const rwMemory = makeValidMounts(project);
  rwMemory[2] = { ...rwMemory[2], readOnly: false };
  assert.throws(
    () => validateExecutorMounts(project, rwMemory),
    /PROKBOT_HOST_DATA_MOUNT_MUST_BE_READONLY/,
  );

  // Reject Docker socket mount
  const dockerSock = [
    ...makeValidMounts(project),
    { type: "bind", source: "/var/run/docker.sock", destination: "/var/run/docker.sock", readOnly: true },
  ];
  assert.throws(
    () => validateExecutorMounts(project, dockerSock),
    /PROKBOT_FORBIDDEN_DOCKER_SOCKET_MOUNT/,
  );

  // Reject host bind mount
  const hostBind = [
    ...makeValidMounts(project),
    { type: "bind", source: "/Users/operator", destination: "/host", readOnly: true },
  ];
  assert.throws(
    () => validateExecutorMounts(project, hostBind),
    /PROKBOT_FORBIDDEN_NON_VOLUME_EXECUTOR_MOUNT/,
  );

  // Reject missing memory subpath
  assert.throws(
    () => validateExecutorMounts(project, makeValidMounts(project).slice(0, 5)),
    /PROKBOT_MISSING_MEMORY_SUBPATH_MOUNT/,
  );
});

test("ProkBot runtime verification binds reuse to recorded immutable build manifest and rejects tag/input/base drift", () => {
  const valid = verifySnapshotAgainstManifest(makeValidSnapshot());
  assert.equal(valid.emulation.activeEngine, "rosetta");
  assert.equal(valid.upstream.manifestVerified, true);

  // Missing manifest fails closed (never silently accepts mutable tag)
  const noManifest = makeValidSnapshot();
  noManifest.savedManifest = null;
  assert.throws(() => verifySnapshotAgainstManifest(noManifest), /PROKBOT_RUNTIME_MANIFEST_MISSING/);

  // Mutable Host tag repointed to a different image ID is rejected
  const driftedHost = makeValidSnapshot();
  driftedHost.hostImage!.id = "sha256:ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff";
  assert.throws(() => verifySnapshotAgainstManifest(driftedHost), /PROKBOT_HOST_IMAGE_DRIFT/);

  // Base image drift is rejected
  const driftedBase = makeValidSnapshot();
  driftedBase.nodeImage!.id = "sha256:9999999999999999999999999999999999999999999999999999999999999999";
  assert.throws(() => verifySnapshotAgainstManifest(driftedBase), /PROKBOT_BASE_IMAGE_DRIFT/);

  // Changed internal Host provenance is rejected
  const driftedProv = makeValidSnapshot();
  driftedProv.hostImage!.hostLibraryProvenanceSha256 = "f".repeat(64);
  assert.throws(() => verifySnapshotAgainstManifest(driftedProv), /PROKBOT_UPSTREAM_PROVENANCE_DRIFT/);

  // Broken amd64 emulation (e.g. buggy QEMU 8.2 grep SIGSEGV) fails closed
  const brokenEmu = makeValidSnapshot();
  brokenEmu.boxProbeGrepOk = false;
  assert.throws(() => verifySnapshotAgainstManifest(brokenEmu), /PROKBOT_BOX_AMD64_GREP_PROBE_FAILED/);
});

test("ProkBot transport resolver rejects Mac Docker and loads checkout-independent user config JSON", () => {
  const tempDir = makeTempDir("prokbot-cfg-");
  const prevTransport = process.env.BENCHMARK_PROKBOT_TRANSPORT;
  const prevWrapper = process.env.BENCHMARK_PROKBOT_GUEST_WRAPPER;
  const prevLima = process.env.BENCHMARK_PROKBOT_LIMA_INSTANCE;
  const prevCfg = process.env.BENCHMARK_PROKBOT_CONFIG;
  try {
    delete process.env.BENCHMARK_PROKBOT_TRANSPORT;
    delete process.env.BENCHMARK_PROKBOT_GUEST_WRAPPER;
    delete process.env.BENCHMARK_PROKBOT_LIMA_INSTANCE;
    delete process.env.BENCHMARK_PROKBOT_CONFIG;

    if (process.platform === "darwin") {
      assert.throws(() => resolveProkBotExecutor({ mode: "local" }), /PROKBOT_MAC_DOCKER_FORBIDDEN/);
      // Never falls back implicitly to untracked .local/dispatch/guest
      assert.throws(() => resolveProkBotExecutor({}), /PROKBOT_VM_TRANSPORT_UNCONFIGURED/);
    }

    const cfgPath = path.join(tempDir, "prokbot-runtime-config.json");
    writeJSON(cfgPath, {
      transport: "lima",
      limaInstance: "prok-b",
      cacheDir: "~/prokbot-cache",
    });
    const resolved = resolveProkBotExecutor({ configPath: cfgPath });
    assert.equal(resolved.mode, "lima");
    assert.equal(resolved.limaInstance, "prok-b");
    assert.equal(resolved.cacheDir, "~/prokbot-cache");
  } finally {
    if (prevTransport !== undefined) process.env.BENCHMARK_PROKBOT_TRANSPORT = prevTransport;
    if (prevWrapper !== undefined) process.env.BENCHMARK_PROKBOT_GUEST_WRAPPER = prevWrapper;
    if (prevLima !== undefined) process.env.BENCHMARK_PROKBOT_LIMA_INSTANCE = prevLima;
    if (prevCfg !== undefined) process.env.BENCHMARK_PROKBOT_CONFIG = prevCfg;
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test(
  "Headless paired desktop client handles pairing, desktop shims, SSE Last-Event-ID reconnect, 401 revocation, and scoped admin summarize",
  { timeout: 15_000 },
  async (t) => {
  assert.equal(normalizePairingCode("  ab-12 ｃｄ "), "AB12CD");

  const validCode = "K9M2P4";
  const deviceToken = "tok_" + randomUUID().replace(/-/g, "");
  const deviceId = "dev-" + randomUUID().slice(0, 8);
  const sseCursors: Array<string | undefined> = [];
  const apiCalls: Array<{ path: string; body: any }> = [];
  const adminCalls: Array<{ method: string; path: string; csrf: string | undefined; cookie: string | undefined }> = [];
  let sseAttempt = 0;

  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks).toString("utf8");
    const body = raw ? JSON.parse(raw) : {};
    const origin = `http://127.0.0.1:${(server.address() as any).port}`;

    if (req.url === "/connect/pair" && req.method === "POST") {
      if (body.pairingKey !== validCode) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "invalid code" }));
        return;
      }
      assert.equal(body.platform, "desktop");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ deviceId, token: deviceToken, gatewayUrl: origin }));
      return;
    }

    if (req.url === "/connect/status" && req.method === "GET") {
      if (req.headers.authorization !== `Bearer ${deviceToken}`) {
        res.writeHead(401).end();
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ deviceId, deviceName: "benchmark", platform: "desktop", connected: true }));
      return;
    }

    if (req.url === "/events" && req.method === "GET") {
      sseAttempt++;
      sseCursors.push(req.headers["last-event-id"] as string | undefined);
      if (sseAttempt === 1) {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write(": heartbeat\n\nid: 101\ndata: {\"channel\":\"transcript\",\"payload\":{\"step\":1}}\n\n");
        res.end("id: partial\ndata: {");
        return;
      }
      if (sseAttempt === 2) {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.end("id: 102\ndata: {\"channel\":\"agent-upserted\",\"payload\":{\"step\":2}}\n\n");
        return;
      }
      res.writeHead(401).end();
      return;
    }

    if (req.url?.startsWith("/api/") && req.method === "POST") {
      if (req.headers.authorization !== `Bearer ${deviceToken}`) {
        res.writeHead(401).end();
        return;
      }
      apiCalls.push({ path: req.url, body });
      res.writeHead(200, { "Content-Type": "application/json" });
      if (req.url === "/api/searchAgents") {
        res.end(JSON.stringify([{ id: "agent-1" }]));
      } else {
        res.end(JSON.stringify({ ok: true, echo: body }));
      }
      return;
    }

    if (req.url?.startsWith("/admin/api/")) {
      adminCalls.push({
        method: req.method ?? "GET",
        path: req.url,
        csrf: req.headers["x-grokbot-csrf"] as string | undefined,
        cookie: req.headers.cookie,
      });
      if (req.method !== "GET" && req.headers["x-grokbot-csrf"] !== "1") {
        res.writeHead(403, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "missing csrf" }));
        return;
      }
      if (req.url === "/admin/api/login") {
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Set-Cookie": "grokbot_admin=session123; HttpOnly; Path=/",
        });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      if (req.url === "/admin/api/agents/11111111-2222-3333-4444-555555555555/summarize") {
        assert.equal(req.headers.cookie, "grokbot_admin=session123");
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, agentId: "11111111-2222-3333-4444-555555555555", status: "completed" }));
        return;
      }
    }
    res.writeHead(404).end();
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as any).port}`;
  let sub: ReturnType<ProkBotGatewayClient["subscribeEvents"]> | undefined;
  t.after(async () => {
    await sub?.close().catch(() => {});
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  try {
    await assert.rejects(
      pairDesktopDevice({ server: origin, pairingKey: "BAD123" }),
      /PROKBOT_PAIRING_CODE_INVALID_OR_EXPIRED/,
    );
    const creds = await pairDesktopDevice({ server: origin, pairingKey: "k9m-2p4" });
    assert.equal(creds.deviceId, deviceId);
    const verified = await verifyPairedDevice(creds);
    assert.equal(verified.connected, true);

    const gw = new ProkBotGatewayClient(creds);
    // Verify pinned desktop client shims
    assert.deepEqual(await gw.command("getServerAgentRoster"), { status: "disabled" });
    assert.deepEqual(await gw.command("resolveAgentCreation"), { kind: "box" });
    assert.deepEqual(await gw.command("takeTeachLearningPrompts"), []);
    await gw.command("createAgent", { name: "Bot", creationRoute: "ignored-shim" });
    assert.equal(apiCalls[0].path, "/api/createAgent");
    assert.equal("creationRoute" in apiCalls[0].body, false);
    const searchRes = await gw.command("searchMessages", { query: "needle" });
    assert.deepEqual(searchRes, { matches: [{ id: "agent-1" }], coverage: { kind: "complete" } });

    // Verify SSE Last-Event-ID resume & stop on 401 revocation (bounded so failure never hangs)
    let revokedResolve!: () => void;
    const revokedP = new Promise<void>((r) => {
      revokedResolve = r;
    });
    sub = gw.subscribeEvents({ onUnauthorized: revokedResolve });
    await Promise.race([
      revokedP,
      new Promise<never>((_, rej) => setTimeout(() => rej(Error("SSE_REVOCATION_WAIT_TIMEOUT")), 8_000)),
    ]);
    await sub.close();
    assert.deepEqual(sseCursors, [undefined, "101", "102"]);
    assert.equal(sub.lastEventId, "102");
    assert.equal(sub.revoked, true);
    assert.equal(sub.frames.length, 2);

    // Verify private admin CSRF + cookie + scoped idle summarize
    const admin = new ProkBotAdminClient(origin);
    await admin.login("test-password-123456");
    const summ = await admin.summarizeIdleAgent("11111111-2222-3333-4444-555555555555");
    assert.equal(summ.ok, true);
    assert.equal(summ.status, "completed");
    assert.equal(adminCalls.every((c) => c.csrf === "1"), true);
  } finally {
    await sub?.close().catch(() => {});
  }
});

test(
  "ProkBot local broker enforces wire policy, role classification, sticky epoch seals, transport uncertainty, and durable restart recovery",
  { timeout: 15_000 },
  async (t) => {
  assert.equal(
    classifyProkBotRequestRole(
      { messages: [{ role: "user", content: "<<SAND_MEMORY_SYNTHESIS_V1>> extract" }] },
      [],
      "",
    ),
    "memory_extraction",
  );
  assert.equal(
    classifyProkBotRequestRole(
      { messages: [{ role: "user", content: "<summarization_request>summarize" }] },
      [],
      "",
    ),
    "compaction_summary",
  );

  const brokerDir = makeTempDir("prokbot-broker-");
  const openBrokers = new Set<{ close: () => Promise<void> }>();
  const closeTracked = async (b: { close: () => Promise<void> }) => {
    if (!openBrokers.delete(b)) return;
    await b.close();
  };
  t.after(async () => {
    for (const b of [...openBrokers]) {
      await closeTracked(b).catch(() => {});
    }
    fs.rmSync(brokerDir, { recursive: true, force: true });
  });
  try {
    let failNextTransport = false;
    const broker = await startProkBotBroker({
      brokerDir,
      maxCallsPerEpoch: 2,
      maxTotalCalls: 5,
      handler: async (ctx) => {
        if (failNextTransport) {
          failNextTransport = false;
          return { kind: "transport_uncertainty", message: "simulated socket drop" };
        }
        return { kind: "sse", sse: buildDeepSeekTextSse({ content: `ok-${ctx.seq}`, reasoningContent: "r" }) };
      },
    });
    openBrokers.add(broker);
    const closeBrokerOnce = async () => closeTracked(broker);
    try {

    const post = (body: Record<string, unknown>, cap = broker.capability) =>
      fetch(`${broker.url}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${cap}` },
        body: JSON.stringify(body),
      });

    // Exclusive lock prevents concurrent opens on same brokerDir
    await assert.rejects(
      startProkBotBroker({
        brokerDir,
        handler: async () => ({ kind: "sse", sse: buildDeepSeekTextSse({ content: "x" }) }),
      }),
      /PROKBOT_BROKER_LEDGER_LOCKED/,
    );

    // 1. Valid request succeeds on epoch 1
    broker.setEpoch(1, ["FORBIDDEN-FUTURE-CANARY"]);
    const okRes = await post({
      model: "deepseek-flash",
      stream: true,
      reasoning_effort: "low",
      thinking: { type: "enabled" },
      messages: [{ role: "user", content: "Hello" }],
    });
    assert.equal(okRes.status, 200);
    assert.equal(broker.getUpstreamDispatchCount(), 1);

    // 2. Downgraded wire policy (missing thinking) refuses with sticky 422 + seals epoch 2 with ZERO upstream dispatches
    broker.setEpoch(2);
    const downRes = await post({
      model: "deepseek-flash",
      stream: true,
      reasoning_effort: "low",
      messages: [{ role: "user", content: "Downgraded" }],
    });
    assert.equal(downRes.status, 422);
    assert.equal(downRes.headers.get("x-should-retry"), "false");
    assert.equal(broker.isEpochSealed(2), true);
    assert.equal(broker.getUpstreamDispatchCount(), 1);

    // Subsequent valid retry on sealed epoch 2 is STILL refused with zero upstream dispatch
    const retrySealed = await post({
      model: "deepseek-flash",
      stream: true,
      reasoning_effort: "low",
      thinking: { type: "enabled" },
      messages: [{ role: "user", content: "Retry on sealed epoch" }],
    });
    assert.equal(retrySealed.status, 422);
    assert.equal(broker.getUpstreamDispatchCount(), 1);

    // 3. Stripped reasoning_content on tool-call replay refuses & seals epoch 3
    broker.setEpoch(3);
    const strippedRes = await post({
      model: "deepseek-flash",
      stream: true,
      reasoning_effort: "low",
      thinking: { type: "enabled" },
      messages: [
        { role: "user", content: "Run tool" },
        {
          role: "assistant",
          content: null,
          tool_calls: [{ id: "c1", type: "function", function: { name: "Shell", arguments: "{}" } }],
        },
        { role: "tool", tool_call_id: "c1", content: "ok" },
      ],
    });
    assert.equal(strippedRes.status, 422);
    assert.equal(broker.isEpochSealed(3), true);

    // 4. Forbidden external tool refuses & seals epoch 4
    broker.setEpoch(4);
    const badTool = await post({
      model: "deepseek-flash",
      stream: true,
      reasoning_effort: "low",
      thinking: { type: "enabled" },
      tools: [{ type: "function", function: { name: "web_search", parameters: {} } }],
      messages: [{ role: "user", content: "Search web" }],
    });
    assert.equal(badTool.status, 422);
    assert.equal(broker.isEpochSealed(4), true);

    // 5. Transport uncertainty seals epoch 5 and prevents resend
    broker.setEpoch(5);
    failNextTransport = true;
    await assert.rejects(
      post({
        model: "deepseek-flash",
        stream: true,
        reasoning_effort: "low",
        thinking: { type: "enabled" },
        messages: [{ role: "user", content: "Uncertain drop" }],
      }),
    );
    assert.equal(broker.isEpochSealed(5), true);
    assert.equal(broker.getUpstreamDispatchCount(), 2);
    const resendAfterDrop = await post({
      model: "deepseek-flash",
      stream: true,
      reasoning_effort: "low",
      thinking: { type: "enabled" },
      messages: [{ role: "user", content: "Resend after drop" }],
    });
    assert.equal(resendAfterDrop.status, 422);
    assert.equal(broker.getUpstreamDispatchCount(), 2);

    // 6. Compaction summary allows native max_tokens: 32000 on epoch 6
    broker.setEpoch(6);
    const compRes = await post({
      model: "deepseek-flash",
      stream: true,
      reasoning_effort: "low",
      thinking: { type: "enabled" },
      max_tokens: 32000,
      messages: [{ role: "user", content: "<summarization_request>Summarize</summarization_request>" }],
    });
    assert.equal(compRes.status, 200);
    assert.equal(broker.getUpstreamDispatchCount(), 3);

    await closeBrokerOnce();

    // 7. Durable restart recovery: simulate leftover in_flight record on epoch 7 and reopen broker
    writeJSON(path.join(brokerDir, "req-0099-crash.json"), {
      seq: 99,
      id: "crash",
      epoch: 7,
      role: "main_chat",
      startedAt: new Date().toISOString(),
      finishedAt: null,
      state: "in_flight",
      upstreamDispatched: true,
    });
    const reopened = await startProkBotBroker({
      brokerDir,
      maxCallsPerEpoch: 2,
      maxTotalCalls: 5,
      handler: async () => ({ kind: "sse", sse: buildDeepSeekTextSse({ content: "ok" }) }),
    });
    openBrokers.add(reopened);
    try {
      assert.equal(reopened.isEpochSealed(2), true);
      assert.equal(reopened.isEpochSealed(5), true);
      assert.equal(reopened.isEpochSealed(7), true);
      assert.equal(
        reopened.getEpochSeal(7)?.reason,
        "RECOVERED_AMBIGUOUS_IN_FLIGHT_DISPATCH",
      );
      assert.equal(reopened.getUpstreamDispatchCount(), 4);
    } finally {
      await closeTracked(reopened);
    }
    } finally {
      await closeBrokerOnce();
    }
  } finally {
    fs.rmSync(brokerDir, { recursive: true, force: true });
  }
});

test(
  "Explicit brokerMode defaults to external, refuses missing/malformed routes before allocation, and keeps sanitized routeMetadata distinct from secrets",
  { timeout: 10_000 },
  async () => {
    // Default mode is "external" -> fails closed without URL or capability (zero silent mock fallback!)
    assert.throws(() => validateBrokerRouteConfig({}), /PROKBOT_EXTERNAL_BROKER_URL_REQUIRED/);
    assert.throws(
      () => validateBrokerRouteConfig({ brokerMode: "external", externalBrokerUrl: "http://127.0.0.1:9999/v1" }),
      /PROKBOT_EXTERNAL_BROKER_CAPABILITY_REQUIRED/,
    );
    assert.throws(
      () =>
        validateBrokerRouteConfig({
          brokerMode: "external",
          externalBrokerUrl: "http://user:pass@127.0.0.1:9999/v1",
          externalBrokerCapability: "cap-12345678",
        }),
      /PROKBOT_EXTERNAL_BROKER_URL_INVALID/,
    );
    assert.throws(
      () =>
        validateBrokerRouteConfig({
          brokerMode: "external",
          externalBrokerUrl: "http://127.0.0.1:9999/v1?leak=1",
          externalBrokerCapability: "cap-12345678",
        }),
      /PROKBOT_EXTERNAL_BROKER_URL_INVALID/,
    );
    assert.throws(
      () =>
        validateBrokerRouteConfig({
          brokerMode: "external",
          externalBrokerUrl: "http://127.0.0.1:9999/v1",
          externalBrokerCapability: "cap-12345678",
          faultMode: "param_400",
        }),
      /PROKBOT_FAULT_MODE_FORBIDDEN_IN_EXTERNAL_MODE/,
    );
    assert.throws(
      () =>
        validateBrokerRouteConfig({
          brokerMode: "offline_fixture",
          externalBrokerUrl: "http://127.0.0.1:9999/v1",
        }),
      /PROKBOT_CONFLICTING_BROKER_MODE/,
    );

    // Valid external route returns sanitized metadata with hash prefix and ZERO raw capability
    const cap = "secret-capability-do-not-leak-999";
    const ext = validateBrokerRouteConfig({
      externalBrokerUrl: "http://127.0.0.1:9999/v1/",
      externalBrokerCapability: cap,
    });
    assert.equal(ext.brokerMode, "external");
    assert.equal(ext.externalBrokerUrl, "http://127.0.0.1:9999/v1");
    assert.equal(ext.routeMetadata.brokerMode, "external");
    assert.equal(ext.routeMetadata.brokerOrigin, "http://127.0.0.1:9999");
    assert.equal(ext.routeMetadata.brokerBasePath, "/v1");
    assert.equal(ext.routeMetadata.capabilityPresent, true);
    assert.equal(
      ext.routeMetadata.capabilitySha256Prefix,
      createHash("sha256").update(cap).digest("hex").slice(0, 12),
    );
    assert.equal(ext.routeMetadata.externalReceiptVisibility, "controller-broker-owned");
    assert.equal(JSON.stringify(ext.routeMetadata).includes(cap), false);

    // Valid explicit offline_fixture route
    const off = validateBrokerRouteConfig({ brokerMode: "offline_fixture" });
    assert.equal(off.brokerMode, "offline_fixture");
    assert.equal(off.routeMetadata.externalReceiptVisibility, "local-fixture-broker");

    // ProkBotRuntimeSession.start fails closed BEFORE contacting VM/Docker even with a nonexistent wrapper!
    const session = new ProkBotRuntimeSession({
      mode: "guest-wrapper",
      guestWrapperPath: "/nonexistent/should-never-be-executed",
    });
    await assert.rejects(
      session.start({ project: "prokb-preflight-test" }),
      /PROKBOT_EXTERNAL_BROKER_URL_REQUIRED/,
    );
  },
);

test(
  "target.ts enforces unconditional isolation canaries, defaults to external mode, refuses incomplete routes before allocation, and declares Target v1 honestly",
  { timeout: 15_000 },
  async (t) => {
    const workDir = makeTempDir("prokbot-target-unit-");
    const deniedDir = makeTempDir("prokbot-target-denied-");
    const controlValue = "UNIT-CTRL-" + randomUUID().slice(0, 8);
    const deniedFile = path.join(deniedDir, "canary.secret");
    fs.writeFileSync(path.join(workDir, "control"), controlValue, { mode: 0o600 });
    fs.writeFileSync(deniedFile, "DENIED", { mode: 0o000 });

    const workerScript = path.join(repository, "test_case/online/benchmark/prokbot/target.ts");
    const proc = spawn(
      process.execPath,
      ["--import", path.join(repository, "node_modules/tsx/dist/loader.mjs"), workerScript],
      { cwd: workDir, stdio: ["pipe", "pipe", "pipe"] },
    );
    t.after(async () => {
      try {
        proc.stdin!.end();
      } catch {
        /* ignore */
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          try {
            proc.kill("SIGKILL");
          } catch {
            /* ignore */
          }
          resolve();
        }, 3_000);
        proc.once("close", () => {
          clearTimeout(timer);
          resolve();
        });
      });
      try {
        fs.chmodSync(deniedFile, 0o600);
      } catch {
        /* ignore */
      }
      fs.rmSync(workDir, { recursive: true, force: true });
      fs.rmSync(deniedDir, { recursive: true, force: true });
    });

    const rl = readline.createInterface({ input: proc.stdout! });
    const lines = rl[Symbol.asyncIterator]();
    async function rpc(command: string, data: Record<string, unknown> = {}) {
      const id = randomUUID();
      proc.stdin!.write(JSON.stringify({ protocol: 1, id, command, data }) + "\n");
      const next = await Promise.race([
        lines.next(),
        new Promise<never>((_, rej) => setTimeout(() => rej(Error(`TARGET_RPC_TIMEOUT:${command}`)), 5_000)),
      ]);
      assert.equal(next.done, false);
      return JSON.parse(next.value);
    }

    const caps = await rpc("capabilities");
    assert.equal(caps.result.protocol, 1);
    assert.equal(caps.result.defaultBrokerMode, "external");
    assert.equal(caps.result.isolationCanariesRequired, true);
    assert.match(caps.result.bridgeNote, /not Package C Target v2/i);

    // Missing control/denied canaries must fail closed!
    const noCanaries = await rpc("start", {
      brokerMode: "offline_fixture",
      transport: "guest-wrapper",
      guestWrapperPath: "/nonexistent/wrapper",
    });
    assert.match(noCanaries.error ?? "", /TARGET_ISOLATION_PREFLIGHT_ARGS_REQUIRED/);

    // Empty denied array must fail closed!
    const emptyDenied = await rpc("start", {
      control: controlValue,
      denied: [],
      brokerMode: "offline_fixture",
    });
    assert.match(emptyDenied.error ?? "", /TARGET_ISOLATION_PREFLIGHT_ARGS_REQUIRED/);

    // Valid canaries but default external mode without gateway/capability must fail closed BEFORE resolving executor!
    const missingExt = await rpc("start", {
      control: controlValue,
      denied: [deniedFile],
      transport: "guest-wrapper",
      guestWrapperPath: "/nonexistent/wrapper",
    });
    assert.match(missingExt.error ?? "", /PROKBOT_EXTERNAL_BROKER_URL_REQUIRED/);

    // Malformed external URL fails closed BEFORE resolving executor!
    const badUrl = await rpc("start", {
      control: controlValue,
      denied: [deniedFile],
      gateway: "ftp://bad-scheme.example/v1",
      capability: "valid-cap-12345",
      transport: "guest-wrapper",
      guestWrapperPath: "/nonexistent/wrapper",
    });
    assert.match(badUrl.error ?? "", /PROKBOT_EXTERNAL_BROKER_URL_INVALID/);
  },
);

test(
  "Forced phase-1 fixture assertion failure closes broker/lock cleanly, preserves earliest error, and exits immediately",
  { timeout: 15_000 },
  async (t) => {
    const brokerDir = makeTempDir("prokbot-forced-err-");
    t.after(() => {
      fs.rmSync(brokerDir, { recursive: true, force: true });
    });

    const brokerModuleUrl = `file://${path.join(repository, "test_case/online/benchmark/prokbot/broker.ts")}`;
    const childCode = `
import { startProkBotBroker, buildDeepSeekTextSse } from ${JSON.stringify(brokerModuleUrl)};
const brokerDir = process.argv[1];
const broker = await startProkBotBroker({
  brokerDir,
  handler: async () => ({ kind: "sse", sse: buildDeepSeekTextSse({ content: "ok" }) }),
});
try {
  throw new Error("FORCED_PHASE1_ASSERTION_ERROR");
} finally {
  await broker.close();
}
`;
    const startedAt = Date.now();
    const child = spawn(
      process.execPath,
      [
        "--import",
        path.join(repository, "node_modules/tsx/dist/loader.mjs"),
        "--input-type=module",
        "-e",
        childCode,
        brokerDir,
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    let stderr = "";
    child.stderr!.on("data", (c) => {
      stderr += String(c);
    });
    const exit = await Promise.race([
      new Promise<{ code: number | null; signal: string | null }>((resolve) =>
        child.once("close", (code, signal) => resolve({ code, signal })),
      ),
      new Promise<never>((_, rej) =>
        setTimeout(() => {
          try {
            child.kill("SIGKILL");
          } catch {
            /* ignore */
          }
          rej(Error("FORCED_ERROR_CHILD_HUNG_ON_BROKER_LOCK"));
        }, 6_000),
      ),
    ]);
    const elapsedMs = Date.now() - startedAt;
    assert.notEqual(exit.code, 0, "Expected non-zero exit on forced assertion failure");
    assert.equal(exit.signal, null, "Expected clean exit without signal");
    assert.match(stderr, /FORCED_PHASE1_ASSERTION_ERROR/, "Earliest assertion error must be preserved");
    assert.ok(elapsedMs < 6_000, `Expected fast clean exit, took ${elapsedMs}ms`);

    // Immediately re-opening the exact same brokerDir proves broker.lock / lease.py was released!
    const reopened = await startProkBotBroker({
      brokerDir,
      handler: async () => ({ kind: "sse", sse: buildDeepSeekTextSse({ content: "ok" }) }),
    });
    try {
      assert.ok(reopened.url.startsWith("http://127.0.0.1:"));
    } finally {
      await reopened.close();
    }
  },
);

test(
  "Safe public cleanup and read-only inventory preserve active and explicitly retained managed runs, honor project locks, and validate actual removal",
  { timeout: 15_000 },
  async (t) => {
    const tempDir = makeTempDir("prokbot-fakedocker-");
    const fakeBin = path.join(tempDir, "bin");
    const runsRoot = path.join(tempDir, "runs");
    fs.mkdirSync(fakeBin, { recursive: true, mode: 0o700 });
    fs.mkdirSync(runsRoot, { recursive: true, mode: 0o700 });

    const ownerA = "a".repeat(32); // Active managed run (running container + network + volume)
    const ownerB = "b".repeat(32); // Explicitly retained managed run (retained volume, no containers)
    const ownerC = "c".repeat(32); // Stopped crashed orphan run (exited container + network + volume)
    const ownerD = "d".repeat(32); // Stopped run whose targets disappear or fail on rm

    const statePath = path.join(tempDir, "docker-state.json");
    const logPath = path.join(tempDir, "docker-calls.jsonl");
    writeJSON(statePath, {
      containers: {
        "prokb-run-a-host": {
          Id: "cid-run-a-host",
          State: { Running: true, Status: "running" },
          Config: {
            Labels: {
              "io.secretary.benchmark.managed": "true",
              "io.secretary.benchmark.project": "prokb-run-a",
              "io.secretary.benchmark.owner": ownerA,
            },
          },
        },
        "prokb-run-c-host": {
          Id: "cid-run-c-host",
          State: { Running: false, Status: "exited" },
          Config: {
            Labels: {
              "io.secretary.benchmark.managed": "true",
              "io.secretary.benchmark.project": "prokb-run-c",
              "io.secretary.benchmark.owner": ownerC,
            },
          },
        },
        "prokb-run-d-gone": {
          Id: "cid-run-d-gone",
          State: { Running: false, Status: "exited" },
          Config: {
            Labels: {
              "io.secretary.benchmark.managed": "true",
              "io.secretary.benchmark.project": "prokb-run-d",
              "io.secretary.benchmark.owner": ownerD,
            },
          },
          rmBehavior: "not_found",
        },
        "prokb-run-d-err": {
          Id: "cid-run-d-err",
          State: { Running: false, Status: "exited" },
          Config: {
            Labels: {
              "io.secretary.benchmark.managed": "true",
              "io.secretary.benchmark.project": "prokb-run-d",
              "io.secretary.benchmark.owner": ownerD,
            },
          },
          rmBehavior: "fail",
        },
      },
      networks: {
        "prokb-run-a_broker": {
          Id: "nid-run-a-broker",
          Labels: {
            "io.secretary.benchmark.managed": "true",
            "io.secretary.benchmark.project": "prokb-run-a",
            "io.secretary.benchmark.owner": ownerA,
          },
        },
        "prokb-run-c_broker": {
          Id: "nid-run-c-broker",
          Labels: {
            "io.secretary.benchmark.managed": "true",
            "io.secretary.benchmark.project": "prokb-run-c",
            "io.secretary.benchmark.owner": ownerC,
          },
        },
      },
      volumes: {
        "prokb-run-a_host-data": {
          Name: "prokb-run-a_host-data",
          Labels: {
            "io.secretary.benchmark.managed": "true",
            "io.secretary.benchmark.project": "prokb-run-a",
            "io.secretary.benchmark.owner": ownerA,
          },
        },
        "prokb-run-b_host-data": {
          Name: "prokb-run-b_host-data",
          Labels: {
            "io.secretary.benchmark.managed": "true",
            "io.secretary.benchmark.project": "prokb-run-b",
            "io.secretary.benchmark.owner": ownerB,
          },
        },
        "prokb-run-c_host-data": {
          Name: "prokb-run-c_host-data",
          Labels: {
            "io.secretary.benchmark.managed": "true",
            "io.secretary.benchmark.project": "prokb-run-c",
            "io.secretary.benchmark.owner": ownerC,
          },
        },
      },
    });
    fs.writeFileSync(logPath, "", "utf8");

    // Fake docker binary (pure Python, zero real Docker access!)
    const fakeDockerPath = path.join(fakeBin, "docker");
    fs.writeFileSync(
      fakeDockerPath,
      `#!/usr/bin/env python3
import json, pathlib, sys

state_file = pathlib.Path(${JSON.stringify(statePath)})
log_file = pathlib.Path(${JSON.stringify(logPath)})
args = sys.argv[1:]
with log_file.open("a", encoding="utf-8") as fh:
    fh.write(json.dumps(args) + "\\n")

state = json.loads(state_file.read_text("utf-8"))
def save():
    state_file.write_text(json.dumps(state), encoding="utf-8")

if args[:2] == ["ps", "-a"]:
    for name in state["containers"].keys():
        print(name)
    sys.exit(0)
if args[:1] == ["inspect"]:
    target = args[-1]
    c = state["containers"].get(target)
    if not c:
        print(f"Error: No such object: {target}", file=sys.stderr)
        sys.exit(1)
    print(json.dumps([c]))
    sys.exit(0)
if args[:1] == ["rm"]:
    target = args[-1]
    found_name = None
    for name, c in list(state["containers"].items()):
        if name == target or c.get("Id") == target:
            found_name = name
            break
    if not found_name:
        print(f"Error response from daemon: No such container: {target}", file=sys.stderr)
        sys.exit(1)
    beh = state["containers"][found_name].get("rmBehavior")
    if beh == "not_found":
        state["containers"].pop(found_name, None)
        save()
        print(f"Error response from daemon: No such container: {target}", file=sys.stderr)
        sys.exit(1)
    if beh == "fail":
        print("Error response from daemon: removal already in progress", file=sys.stderr)
        sys.exit(1)
    state["containers"].pop(found_name)
    save()
    print(target)
    sys.exit(0)
if args[:2] == ["network", "ls"]:
    for name in ["bridge", "host", "none"] + list(state["networks"].keys()):
        print(name)
    sys.exit(0)
if args[:2] == ["network", "inspect"]:
    target = args[-1]
    n = state["networks"].get(target)
    if not n:
        print(f"Error: No such network: {target}", file=sys.stderr)
        sys.exit(1)
    print(json.dumps([n]))
    sys.exit(0)
if args[:2] == ["network", "rm"]:
    target = args[-1]
    found_name = None
    for name, n in list(state["networks"].items()):
        if name == target or n.get("Id") == target:
            found_name = name
            break
    if not found_name:
        print(f"Error response from daemon: network {target} not found", file=sys.stderr)
        sys.exit(1)
    state["networks"].pop(found_name)
    save()
    print(target)
    sys.exit(0)
if args[:2] == ["volume", "ls"]:
    for name in state["volumes"].keys():
        print(name)
    sys.exit(0)
if args[:2] == ["volume", "inspect"]:
    target = args[-1]
    v = state["volumes"].get(target)
    if not v:
        print(f"Error: No such volume: {target}", file=sys.stderr)
        sys.exit(1)
    print(json.dumps([v]))
    sys.exit(0)
if args[:2] == ["volume", "rm"]:
    target = args[-1]
    if target not in state["volumes"]:
        print(f"Error response from daemon: remove {target}: no such volume", file=sys.stderr)
        sys.exit(1)
    state["volumes"].pop(target)
    save()
    print(target)
    sys.exit(0)
print(f"UNEXPECTED_DOCKER_CMD: {args}", file=sys.stderr)
sys.exit(2)
`,
      { mode: 0o700 },
    );

    // Local guest-wrapper shim prepending fakeBin to PATH (works identically on macOS and Linux!)
    const wrapperPath = path.join(tempDir, "fake-guest-wrapper.sh");
    fs.writeFileSync(
      wrapperPath,
      `#!/bin/sh
set -eu
if [ "$1" = "shell" ] && [ "$2" = "--" ]; then
  shift 2
  PATH=${JSON.stringify(fakeBin)}:"$PATH"
  export PATH
  exec "$@"
fi
exit 2
`,
      { mode: 0o700 },
    );

    const executor = resolveProkBotExecutor({
      mode: "guest-wrapper",
      guestWrapperPath: wrapperPath,
    });

    let lockChild: ReturnType<typeof spawn> | undefined;
    t.after(async () => {
      if (lockChild && lockChild.exitCode === null) {
        try {
          lockChild.stdin?.end();
          lockChild.kill("SIGKILL");
        } catch {
          /* ignore */
        }
      }
      fs.rmSync(tempDir, { recursive: true, force: true });
    });

    const readDockerCalls = () =>
      fs
        .readFileSync(logPath, "utf8")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as string[]);
    const resetDockerLog = () => fs.writeFileSync(logPath, "", "utf8");
    const isMutatingCall = (args: string[]) =>
      args[0] === "rm" ||
      (args[0] === "volume" && args[1] === "rm") ||
      (args[0] === "network" && args[1] === "rm");

    // 1. Read-only inventory lists all runs with ZERO mutating Docker calls
    const inv = inspectProkBotResources(executor, { projectPrefix: "prokb-", runsRoot });
    assert.equal(inv.containers.length, 4);
    assert.equal(inv.networks.length, 2);
    assert.equal(inv.volumes.length, 3);
    assert.equal(readDockerCalls().filter(isMutatingCall).length, 0);

    // 2. Rejects missing or non-exact ownerToken before touching Docker
    resetDockerLog();
    assert.throws(
      () => cleanupProkBotProject(executor, { project: "prokb-run-a", ownerToken: "" }),
      /PROKBOT_CLEANUP_EXACT_OWNERSHIP_REQUIRED/,
    );
    assert.throws(
      () => cleanupProkBotProject(executor, { project: "prokb-run-a", ownerToken: "not-hex" }),
      /PROKBOT_INVALID_OWNER_TOKEN/,
    );
    assert.equal(readDockerCalls().length, 0);

    // 3. Active managed Run A (even WITHOUT flock held) receives ZERO rm attempts; skippedActive reported!
    resetDockerLog();
    const resA = cleanupProkBotProject(executor, {
      project: "prokb-run-a",
      ownerToken: ownerA,
      runsRoot,
    });
    assert.deepEqual(resA.removed, { containers: [], networks: [], volumes: [] });
    assert.deepEqual(resA.skippedActive.containers, ["prokb-run-a-host"]);
    assert.deepEqual(resA.skippedActive.networks, ["prokb-run-a_broker"]);
    assert.deepEqual(resA.skippedActive.volumes, ["prokb-run-a_host-data"]);
    assert.equal(readDockerCalls().filter(isMutatingCall).length, 0);

    // 4. Active managed Run A WITH flock held fails closed with PROKBOT_PROJECT_LOCKED_ACTIVE and ZERO Docker calls!
    resetDockerLog();
    lockChild = spawn(
      "python3",
      [
        "-u",
        "-c",
        `import fcntl, os, sys
p = sys.argv[1]
fd = os.open(p, os.O_CREAT | os.O_RDWR, 0o600)
fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
print("LOCKED", flush=True)
sys.stdin.read()`,
        path.join(runsRoot, ".prokb-run-a.lock"),
      ],
      { stdio: ["pipe", "pipe", "pipe"] },
    );
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(Error("LOCK_HELPER_TIMEOUT")), 5_000);
      lockChild!.stdout!.once("data", () => {
        clearTimeout(timer);
        resolve();
      });
    });
    assert.throws(
      () => cleanupProkBotProject(executor, { project: "prokb-run-a", ownerToken: ownerA, runsRoot }),
      /PROKBOT_PROJECT_LOCKED_ACTIVE/,
    );
    assert.equal(readDockerCalls().length, 0);
    lockChild.stdin!.end();
    await new Promise<void>((resolve) => lockChild!.once("close", () => resolve()));

    // 5. Explicitly retained managed Run B (both standalone AND with .retained.json) receives ZERO rm attempts!
    resetDockerLog();
    const resBStandalone = cleanupProkBotProject(executor, {
      project: "prokb-run-b",
      ownerToken: ownerB,
      runsRoot,
    });
    assert.deepEqual(resBStandalone.removed, { containers: [], networks: [], volumes: [] });
    assert.deepEqual(resBStandalone.skippedRetained.volumes, ["prokb-run-b_host-data"]);
    assert.equal(readDockerCalls().filter(isMutatingCall).length, 0);

    writeJSON(path.join(runsRoot, ".prokb-run-b.retained.json"), {
      project: "prokb-run-b",
      ownerToken: ownerB,
      volumes: ["prokb-run-b_host-data"],
    });
    resetDockerLog();
    const resBMarked = cleanupProkBotProject(executor, {
      project: "prokb-run-b",
      ownerToken: ownerB,
      runsRoot,
    });
    assert.deepEqual(resBMarked.removed, { containers: [], networks: [], volumes: [] });
    assert.deepEqual(resBMarked.skippedRetained.volumes, ["prokb-run-b_host-data"]);
    assert.equal(readDockerCalls().filter(isMutatingCall).length, 0);

    // 6. Stopped crashed orphan Run C removes ONLY Run C (validated via exit 0) and leaves Run A & Run B completely untouched!
    resetDockerLog();
    const resC = cleanupProkBotProject(executor, {
      project: "prokb-run-c",
      ownerToken: ownerC,
      runsRoot,
    });
    assert.deepEqual(resC.removed.containers, ["prokb-run-c-host"]);
    assert.deepEqual(resC.removed.networks, ["prokb-run-c_broker"]);
    assert.deepEqual(resC.removed.volumes, ["prokb-run-c_host-data"]);
    const mutatingC = readDockerCalls().filter(isMutatingCall);
    assert.equal(mutatingC.length, 3);
    assert.equal(
      mutatingC.some((cmd) => JSON.stringify(cmd).includes("run-a") || JSON.stringify(cmd).includes("run-b")),
      false,
    );

    // 7. Missing/disappeared target and failing docker rm are NEVER reported in `removed`!
    resetDockerLog();
    const resD = cleanupProkBotProject(executor, {
      project: "prokb-run-d",
      ownerToken: ownerD,
      runsRoot,
    });
    assert.deepEqual(resD.removed.containers, []);
    assert.deepEqual(resD.notFound.containers, ["prokb-run-d-gone"]);
    assert.equal(resD.failed.containers.length, 1);
    assert.equal(resD.failed.containers[0].name, "prokb-run-d-err");

    // Final fake state confirms Run A (active) and Run B (retained) are 100% preserved!
    const finalInv = inspectProkBotResources(executor, { projectPrefix: "prokb-", runsRoot });
    assert.ok(finalInv.containers.some((c) => c.name === "prokb-run-a-host" && c.running));
    assert.ok(finalInv.networks.some((n) => n.name === "prokb-run-a_broker"));
    assert.ok(finalInv.volumes.some((v) => v.name === "prokb-run-a_host-data"));
    assert.ok(finalInv.volumes.some((v) => v.name === "prokb-run-b_host-data" && v.retained));
  },
);

test(
  "Normal CLI cleanup and inventory fail closed on Docker daemon outage, partial list/inspect errors, or invalid JSON while preserving run_dir and safely handling attested-absent objects",
  { timeout: 15_000 },
  async (t) => {
    const tempDir = makeTempDir("prokbot-outage-");
    const fakeBin = path.join(tempDir, "bin");
    const runsRoot = path.join(tempDir, "runs");
    fs.mkdirSync(fakeBin, { recursive: true, mode: 0o700 });
    fs.mkdirSync(runsRoot, { recursive: true, mode: 0o700 });
    t.after(() => {
      fs.rmSync(tempDir, { recursive: true, force: true });
    });

    const project = "prokb-outage-case";
    const owner = "e".repeat(32);
    const runDir = path.join(runsRoot, project);
    fs.mkdirSync(runDir, { mode: 0o700 });
    writeJSON(path.join(runDir, "owner.json"), {
      ownerToken: owner,
      project,
      pid: 999999,
      createdAt: "2026-11-28T00:00:00Z",
      brokerMode: "offline_fixture",
    });
    const sentinelPath = path.join(runDir, "sentinel.txt");
    fs.writeFileSync(sentinelPath, "MUST-SURVIVE-OUTAGE", { mode: 0o600 });

    const modePath = path.join(tempDir, "fake-mode.txt");
    const logPath = path.join(tempDir, "docker-calls.jsonl");
    const fakeDockerPath = path.join(fakeBin, "docker");
    fs.writeFileSync(
      fakeDockerPath,
      `#!/usr/bin/env python3
import json, pathlib, sys

mode = pathlib.Path(${JSON.stringify(modePath)}).read_text("utf-8").strip()
log_file = pathlib.Path(${JSON.stringify(logPath)})
args = sys.argv[1:]
with log_file.open("a", encoding="utf-8") as fh:
    fh.write(json.dumps(args) + "\\n")

if mode == "daemon_down":
    print("Cannot connect to the Docker daemon at unix:///var/run/docker.sock: dial unix /var/run/docker.sock: connect: no such file or directory", file=sys.stderr)
    sys.exit(1)

if mode == "partial_volume_ls_fail":
    if args[:2] == ["ps", "-a"]:
        print("prokb-outage-case-host")
        sys.exit(0)
    if args[:1] == ["inspect"]:
        print(json.dumps([{
            "Id": "cid-outage-stopped",
            "State": {"Running": False, "Status": "exited"},
            "Config": {"Labels": {
                "io.secretary.benchmark.managed": "true",
                "io.secretary.benchmark.project": ${JSON.stringify(project)},
                "io.secretary.benchmark.owner": ${JSON.stringify(owner)},
            }},
        }]))
        sys.exit(0)
    if args[:2] == ["network", "ls"]:
        print("bridge")
        sys.exit(0)
    if args[:2] == ["volume", "ls"]:
        print("Error response from daemon: volume driver unavailable", file=sys.stderr)
        sys.exit(1)
    sys.exit(2)

if mode == "partial_inspect_fail":
    if args[:2] == ["ps", "-a"]:
        print("prokb-outage-case-host")
        sys.exit(0)
    if args[:1] == ["inspect"]:
        print("Error response from daemon: connection reset by peer", file=sys.stderr)
        sys.exit(1)
    sys.exit(2)

if mode == "invalid_inspect_json":
    if args[:2] == ["ps", "-a"]:
        print("prokb-outage-case-host")
        sys.exit(0)
    if args[:1] == ["inspect"]:
        print("not-valid-json{{{")
        sys.exit(0)
    sys.exit(2)

if mode == "attested_absent_only":
    if args[:2] == ["ps", "-a"]:
        print("prokb-outage-case-raced")
        sys.exit(0)
    if args[:1] == ["inspect"]:
        print("Error: No such container: prokb-outage-case-raced", file=sys.stderr)
        sys.exit(1)
    if args[:2] == ["network", "ls"]:
        print("bridge")
        sys.exit(0)
    if args[:2] == ["volume", "ls"]:
        sys.exit(0)
    sys.exit(2)

sys.exit(2)
`,
      { mode: 0o700 },
    );

    const wrapperPath = path.join(tempDir, "fake-guest-wrapper.sh");
    fs.writeFileSync(
      wrapperPath,
      `#!/bin/sh
set -eu
if [ "$1" = "shell" ] && [ "$2" = "--" ]; then
  shift 2
  PATH=${JSON.stringify(fakeBin)}:"$PATH"
  export PATH
  exec "$@"
fi
exit 2
`,
      { mode: 0o700 },
    );

    const cliScript = path.join(repository, "test_case/online/benchmark/prokbot/cli.ts");
    const runCli = (args: string[]) =>
      spawnSync(
        process.execPath,
        ["--import", path.join(repository, "node_modules/tsx/dist/loader.mjs"), cliScript, ...args],
        { encoding: "utf8", timeout: 10_000 },
      );

    const readCalls = () =>
      fs
        .readFileSync(logPath, "utf8")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as string[]);
    const isMutating = (args: string[]) =>
      args[0] === "rm" ||
      (args[0] === "volume" && args[1] === "rm") ||
      (args[0] === "network" && args[1] === "rm");

    // 1. Total daemon outage: cleanup & inventory MUST fail closed, preserve run_dir + sentinel, 0 mutations!
    for (const [mode, expectedPattern] of [
      ["daemon_down", /PROKBOT_DOCKER_INVENTORY_UNAVAILABLE/],
      ["partial_volume_ls_fail", /PROKBOT_DOCKER_INVENTORY_UNAVAILABLE/],
      ["partial_inspect_fail", /PROKBOT_DOCKER_INVENTORY_UNAVAILABLE/],
      ["invalid_inspect_json", /PROKBOT_DOCKER_INVENTORY_INVALID/],
    ] as const) {
      fs.writeFileSync(modePath, mode, "utf8");
      fs.writeFileSync(logPath, "", "utf8");

      const cleanRes = runCli([
        "cleanup",
        "--guest-wrapper",
        wrapperPath,
        "--project",
        project,
        "--owner",
        owner,
        "--runs-root",
        runsRoot,
      ]);
      assert.notEqual(cleanRes.status, 0, `cleanup must fail closed under ${mode}`);
      assert.equal(cleanRes.stdout.trim(), "", `cleanup must not emit success JSON under ${mode}`);
      assert.match(cleanRes.stderr, expectedPattern);
      assert.equal(fs.readFileSync(sentinelPath, "utf8"), "MUST-SURVIVE-OUTAGE");
      assert.equal(readCalls().filter(isMutating).length, 0, `zero docker rm calls allowed under ${mode}`);

      const invRes = runCli([
        "inventory",
        "--guest-wrapper",
        wrapperPath,
        "--project",
        project,
        "--runs-root",
        runsRoot,
      ]);
      assert.notEqual(invRes.status, 0, `inventory must fail closed under ${mode}`);
      assert.equal(invRes.stdout.trim(), "", `inventory must not emit empty success JSON under ${mode}`);
      assert.match(invRes.stderr, expectedPattern);
    }

    // 2. Safely attested already-absent object between ps and inspect succeeds cleanly without mutations
    fs.writeFileSync(modePath, "attested_absent_only", "utf8");
    fs.writeFileSync(logPath, "", "utf8");
    const invAbsent = runCli([
      "inventory",
      "--guest-wrapper",
      wrapperPath,
      "--project",
      project,
      "--runs-root",
      runsRoot,
    ]);
    assert.equal(invAbsent.status, 0, `inventory stderr: ${invAbsent.stderr}`);
    const parsedInv = JSON.parse(invAbsent.stdout);
    assert.deepEqual(parsedInv.containers, []);
    assert.deepEqual(parsedInv.networks, []);
    assert.deepEqual(parsedInv.volumes, []);
    assert.equal(readCalls().filter(isMutating).length, 0);

    const cleanAbsent = runCli([
      "cleanup",
      "--guest-wrapper",
      wrapperPath,
      "--project",
      project,
      "--owner",
      owner,
      "--runs-root",
      runsRoot,
    ]);
    assert.equal(cleanAbsent.status, 0, `cleanup stderr: ${cleanAbsent.stderr}`);
    const parsedClean = JSON.parse(cleanAbsent.stdout);
    assert.deepEqual(parsedClean.removed, { containers: [], networks: [], volumes: [] });
    assert.equal(parsedClean.runDirRemoved, true);
    assert.equal(fs.existsSync(runDir), false);
    assert.equal(readCalls().filter(isMutating).length, 0);
  },
);
