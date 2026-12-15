// Drive the actual H2 journal, adapter, loopback endpoint and shutdown.
// Only the product, its Store, PG and their setup/diagnostics are simulated.
import test, { type TestContext } from "node:test";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { registerHooks } from "node:module";
import { sha } from "../../online/benchmark/io.ts";
import { pairProfile } from "../../online/benchmark/measurement/v3/pair.ts";
import { prepareFormal } from "../../online/benchmark/measurement/formal/run.ts";
import {
  formalDigest,
  fixedWindow,
  fixedWindowPolicy,
} from "../../online/benchmark/measurement/formal/contract.ts";
import {
  formalRoot,
  load,
  replay,
  sealFormal,
  stopFormal,
  verifyFormal,
} from "../../online/benchmark/measurement/formal/journal.ts";
import {
  windowSchedule,
  disabledJudge,
} from "../../online/benchmark/measurement/formal/schedule/batch.ts";
import {
  coreRoot,
  nativeEvidence,
} from "../../online/benchmark/measurement/formal/secretary/native-store.ts";
import { initialBlock } from "../../online/benchmark/measurement/v3/secretary/native.ts";
import { worker } from "./measurement-formal-block-worker.ts";
import { captureReadback } from "./measurement-formal-capture-budget.ts";

const h = sha("test");
const secretary = {
  runtime: h,
  adapter: h,
  initial: h,
  prompts: h,
  profile: pairProfile("secretary", fixedWindow),
  tools: ["sandbox_mail", "sandbox_task_registry", "sandbox_resource_read"],
  permissions: ["isolated", "resource-pages-v2"],
};
function fixture() {
  return windowSchedule({
    purpose: "window",
    batch: "test-" + randomUUID(),
    seed: h,
    route: {
      kind: "fixture",
      endpoint: "http://127.0.0.1:1/v1/chat/completions",
    },
    semanticTime: "2026-12-14T11:00:00.000Z",
    deadline: "2030-01-01T00:00:00.000Z",
    idleMs: 60000,
    backoffMs: 10,
    maxDurationMs: 180000,
    maxSteps: 180,
    conditions: {
      windowPolicy: fixedWindowPolicy,
      source: h,
      tooling: h,
      policy: h,
      evidence: nativeEvidence,
      judge: disabledJudge,
      arms: {
        secretary,
        prokbot: {
          ...secretary,
          profile: pairProfile("prokbot", fixedWindow),
          prokbotBuild: {
            variant: "original",
            fingerprint: h,
            manifestSha256: h,
            hostImageId: "sha256:" + h,
          },
        },
      },
    },
  });
}

function product(fault: string, reason?: string) {
  const { app } = worker(!reason);
  const { native, feedback } = initialBlock(app, "original");
  native.epoch = 1;
  if (["active", "both"].includes(fault)) native.active = ["pending"];
  if (["missing", "both", "invalid", "withdrawn"].includes(fault)) {
    native.backlog = [];
    if (fault === "withdrawn") feedback.input!.state = "WITHDRAWN";
    else feedback.input = null;
  }
  if (fault === "invalid") native.block!.payload.sent = true;
  if (fault === "expired")
    native.jobs = [
      { ...native.jobs[0], next_attempt_at: "2031-01-01T00:00:00.000Z" },
    ];
  let request = "",
    live = true,
    failWrites = 0;
  const commands: string[] = [];
  let budgets: ReturnType<typeof captureReadback>;
  const owner = "test-owner",
    instance = "test-instance";
  function observeCore() {
    const state = request ? native.state : "IDLE";
    return {
      identity: {
        state,
        session_id: native.session,
        data_domain_id: owner,
        instance_id: instance,
      },
      cursor: {
        owner,
        sequence: native.sequence,
        digest: native.digest,
        token: "test-cursor",
      },
      requests: request
        ? [
            {
              receipt: { request_id: request },
              resources: [
                {
                  type: "Input",
                  id: "original",
                  revision: "3",
                  state: feedback.input?.state ?? "CLAIMED",
                },
              ],
            },
          ]
        : [],
      core: {
        overview: {
          session: { state },
          roles: budgets.map(({ role, empty }) => ({
            role,
            status: "available",
            configured_budget: structuredClone(empty),
          })),
        },
        calls: [],
        alignment: [],
        maintenance: [
          {
            cycles: [
              {
                id: "maintenance",
                owner: native.jobs[0],
                state: "PENDING",
                source_boundary: { start_sequence: 12, end_sequence: 31 },
                sources: { items: [] },
              },
            ],
          },
        ],
      },
      tasks: [],
      operations: [],
      messages: [],
      issues: [],
      world: { batches: [] },
    };
  }
  const mockWorker = {
    pid: 42,
    interrupted: false,
    get running() {
      return live;
    },
    async call(command: string, data: Record<string, string>) {
      commands.push(
        command === "blocked" ? (data.inventory ? "final" : "first") : command,
      );
      if (command === "start") {
        budgets = captureReadback(
          secretary.profile,
          fault === "endpoint"
            ? data.endpoint === "http://127.0.0.1:1/v1"
              ? "http://127.0.0.1:2/v1"
              : "http://127.0.0.1:1/v1"
            : data.endpoint,
        );
        if (fault === "budget" || fault === "budget-close")
          budgets.at(-1)!.empty.policy_id = sha("different policy");
        return {
          containment: true,
          budgets,
          ...(fault === "ack" ? {} : { timer: fault === "timer" }),
          endpoint: {
            api_version: "1",
            url: "http://127.0.0.1:" + data.port,
            pid: 43,
            token: "fixture",
            data_domain_id: owner,
            instance_id: instance,
          },
        };
      }
      if (command === "deliver") {
        request = data.request;
        if (fault === "guard") live = false;
        return {
          request,
          producer: data.producer,
          text: data.text,
          inputId: "original",
          channel: "messages:MASTER(" + data.route + ")",
        };
      }
      if (command === "stop") return true;
      if (command !== "blocked") throw Error("unexpected " + command);
      if (data.inventory) {
        if (fault === "cleanup") throw Error("FINAL_READ");
        return { native, inventory: {} };
      }
      if (fault === "drift") live = false;
      if (fault === "record" || fault === "double")
        failWrites = fault === "double" ? 2 : 1;
      if (["read", "cleanup", "pre-read"].includes(fault))
        throw Error("S_WORKER_blocked_FAILED");
      return data.inputId ? { native, feedback } : native;
    },
    async close() {
      commands.push("group");
      if (fault === "cleanup" || fault === "budget-close") throw Error("GROUP");
      return { forced: false };
    },
  };
  return {
    commands,
    observeCore,
    launch: () => mockWorker,
    stopDatabase: () => {
      commands.push("pg");
    },
    refuseWrite() {
      if (!failWrites) return false;
      failWrites--;
      return true;
    },
  };
}

test("sealed blocked adapter", async (t) => {
  const disabled = process.env.BENCHMARK_DISABLE_TARGET;
  delete process.env.BENCHMARK_DISABLE_TARGET;
  let target: ReturnType<typeof product>;
  let beforeOpen: (() => void) | undefined;
  const noop = () => {};
  const fake = {
    secretarySettings: () => secretary,
    verifySources: () => ({}),
    observeCore: () => target.observeCore(),
    portNumber: () => 40001,
    launch: () => target.launch(),
    newDatabase: () => ({ systemID: "id", port: 40002 }),
    initializeDatabase: noop,
    startDatabase: noop,
    createDatabase: noop,
    verifyDatabase: noop,
    coreDSN: () => "fixture",
    stopDatabase: () => target.stopDatabase(),
    controlID: () => "id",
    pgRunning: () => false,
    nativeCollector: () => {
      beforeOpen?.();
      return {
        initial: () => ({}),
        before: () => ({}),
        after: () => ({}),
      };
    },
  };
  const replacements: Record<string, string[]> = {
    "/formal/secretary/settings.ts": ["secretarySettings"],
    "/formal/secretary/native-collect.ts": ["nativeCollector"],
    "/v3/source.ts": ["verifySources"],
    "/v3/secretary/sandbox.ts": ["launch", "portNumber"],
    "/v3/secretary/observer.ts": ["observeCore"],
    "/benchmark/postgres.ts": [
      "newDatabase",
      "initializeDatabase",
      "startDatabase",
      "createDatabase",
      "verifyDatabase",
      "coreDSN",
      "stopDatabase",
      "controlID",
      "pgRunning",
    ],
  };
  const fixtureKey = Symbol.for("A9-adapter");
  Reflect.set(globalThis, fixtureKey, fake);
  const hooks = registerHooks({
    resolve(name, context, next) {
      const resolved = next(name, context);
      for (const [suffix, keys] of Object.entries(replacements)) {
        if (!resolved.url.endsWith(suffix)) continue;
        const code =
          "export * from " +
          JSON.stringify(resolved.url + "?original") +
          ";export const {" +
          keys.join(",") +
          "}=globalThis[Symbol.for('A9-adapter')];";
        return {
          shortCircuit: true,
          url: "data:text/javascript," + encodeURIComponent(code),
        };
      }
      return resolved;
    },
  });
  t.after(() => {
    hooks.deregister();
    Reflect.deleteProperty(globalThis, fixtureKey);
    if (disabled !== undefined) process.env.BENCHMARK_DISABLE_TARGET = disabled;
  });
  const { executeSecretary } =
    await import("../../online/benchmark/measurement/formal/secretary/index.ts");
  const open = fs.openSync;
  t.mock.method(
    fs,
    "openSync",
    (file: fs.PathLike, flags: fs.OpenMode, mode?: fs.Mode) => {
      if (
        flags === "wx" &&
        String(file).endsWith(".blob") &&
        target.refuseWrite()
      )
        throw Error("STORE");
      return open(file, flags, mode);
    },
  );
  t.mock.method(globalThis, "fetch", async (url: string) => {
    if (url !== "http://127.0.0.1:40001/api/v1/diagnostics/overview")
      throw Error("NETWORK");
    return new Response("", { status: 401 });
  });
  async function prepare(t: TestContext, fault: string, reason?: string) {
    target = product(fault, reason);
    const s = fixture(),
      id = s.manifest.runs[0].run;
    const current = () => s.select(id).spec;
    const { freeze } = await prepareFormal({ current });
    const root = formalRoot(id),
      domain = path.dirname(path.dirname(coreRoot(current().bindings.domain)));
    t.after(() => {
      for (const dir of [root, domain])
        fs.rmSync(dir, { recursive: true, force: true });
    });
    return { s, id, current, freeze, root };
  }
  function inspect(root: string) {
    const data = replay(root);
    const refs = (name: string) => data.refs.filter((r) => r.source === name);
    const bytes = (name: string) => {
      const source = name.startsWith("formal.") ? name : "secretary." + name;
      const ref = refs(source).at(-1);
      if (!ref || !("value" in ref.content)) throw Error("Missing " + source);
      return load(root, ref.content.value).toString();
    };
    const read = (name: string) => JSON.parse(bytes(name));
    return { data, refs, bytes, read };
  }
  await t.test(
    "zero-cursor stop resumes only before the first domain",
    async (t: TestContext) => {
      const { s, id, current, freeze, root } = await prepare(t, "budget");
      const options = { id, current, freeze };
      // createFormalAdapter calls the substituted collector after opening the
      // real H2 endpoint and before checking the first action's stop flag.
      beforeOpen = () => {
        stopFormal(id);
      };
      try {
        for (const epoch of [1, 2]) {
          t.after(() =>
            fs.rmSync(
              path.join(path.dirname(root), ".stop-" + sha(id) + "-" + epoch),
              { force: true },
            ),
          );
          await executeSecretary(options, epoch === 1 ? "run" : "resume", s);
          const { data, read } = inspect(root);
          t.assert.equal(data.state, "PAUSED");
          t.assert.equal(data.starts, epoch);
          t.assert.equal(data.cursor, 0);
          t.assert.equal(data.owners.size, 0);
          t.assert.equal(data.wire.size, 0);
          t.assert.equal(data.checkpoints.length, 0);
          t.assert.deepEqual(target.commands, []);
          t.assert.equal(
            read("formal.endpoint-stopped").secretaryPolicy,
            formalDigest({
              version: "capture-budget-v1",
              freeze,
              domain: current().bindings.domain,
              epoch,
              boots: [],
            }),
          );
        }
      } finally {
        beforeOpen = undefined;
      }
      const domain = path.dirname(
        path.dirname(coreRoot(current().bindings.domain)),
      );
      const head = replay(root).head;
      fs.mkdirSync(domain, { recursive: true, mode: 0o700 });
      await t.assert.rejects(
        executeSecretary(options, "resume", s),
        /FORMAL_SECRETARY_REUSE/,
      );
      t.assert.deepEqual(replay(root).head, head);
      t.assert.deepEqual(target.commands, []);
      fs.rmdirSync(domain);
      // A fresh worker can start, but its invalid readback still blocks.
      await t.assert.rejects(
        executeSecretary(options, "resume", s),
        /FORMAL_CAPTURE_BUDGET/,
      );
      t.assert.deepEqual(target.commands, ["start", "stop", "group", "pg"]);
      t.assert.equal(
        inspect(root).read("formal.endpoint-stopped").secretaryPolicy,
        null,
      );
    },
  );
  for (const fault of ["budget", "budget-close", "endpoint"])
    await t.test(fault, async (t: TestContext) => {
      const { s, id, current, freeze, root } = await prepare(t, fault);
      const options = { id, current, freeze };
      const closure = fault === "budget-close";
      const code = "FORMAL_CAPTURE_BUDGET";
      await t.assert.rejects(executeSecretary(options, "run", s), {
        message: closure ? "S_STOP_UNCONFIRMED" : code,
      });
      const { data, refs, read } = inspect(root);
      t.assert.equal(data.failure?.reason, code);
      t.assert.equal(data.failure?.digest, sha(code));
      t.assert.equal(data.state, "FAILED");
      t.assert.equal(data.cursor, 0);
      t.assert.equal(data.wire.size, 0);
      t.assert.equal(data.actions.size, 1);
      t.assert.equal(
        data.actions.get(current().actions[0].key)?.dispatch,
        "UNKNOWN",
      );
      t.assert.equal(refs("formal.endpoint-stopped").length, 1);
      const endpoint = read("formal.endpoint-stopped");
      t.assert.equal(endpoint.secretaryPolicy, null);
      t.assert.equal(endpoint.listening, false);
      t.assert.equal(endpoint.active, 0);
      t.assert.deepEqual(endpoint.calls, []);
      t.assert.equal(refs("secretary.termination").length, 1);
      const termination = read("termination");
      t.assert.equal(termination.confirmed, !closure);
      t.assert.equal(termination.quarantined, true);
      t.assert.equal(termination.tools.state, "STOPPED");
      t.assert.equal(termination.pg.state, "STOPPED");
      t.assert.deepEqual([...data.owners], closure ? ["secretary-domain"] : []);
      t.assert.ok(
        !data.refs.some((r) =>
          [
            "secretary.boot",
            "secretary.delivery",
            "secretary.stopped",
            "formal.track",
          ].includes(r.source),
        ),
      );
      await t.assert.rejects(
        executeSecretary(options, "resume", s),
        /FORMAL_WRONG_MODE/,
      );
      t.assert.deepEqual(replay(root).head, data.head);
      t.assert.deepEqual(target.commands, ["start", "stop", "group", "pg"]);
      await t.assert.rejects(sealFormal(id, freeze), /FORMAL_INCOMPLETE/);
      if (closure)
        await t.assert.rejects(
          sealFormal(id, freeze, { incomplete: true }),
          /FORMAL_STOP_UNCONFIRMED/,
        );
      else {
        const seal = await sealFormal(id, freeze, { incomplete: true });
        const verified = verifyFormal(root, seal.digest);
        t.assert.equal(verified.seal.result, "INCOMPLETE");
        t.assert.deepEqual(verified.failure, data.failure);
      }
    });
  const cases: [string, string, string?][] = [
    ["guard", "GUARD"],
    ["read", "READ"],
    ["drift", "VERIFY"],
    ["record", "RECORD"],
    ["ok", "OBSERVED"],
    ["ack", "VERIFY"],
    ["timer", "VERIFY"],
    ["double", "RECORD"],
    ["cleanup", "READ"],
    ["active", "", "S_NATIVE_UNKNOWN"],
    ["missing", "", "S_NATIVE_PENDING"],
    ["withdrawn", "", "S_NATIVE_PENDING"],
    ["both", "", "S_NATIVE_UNKNOWN"],
    ["invalid", "", "S_NATIVE_BLOCK"],
    ["pre-read", "", "S_WORKER_blocked_FAILED"],
    ["expired", "", "S_NATIVE_EXPIRED"],
    ["late", "", "S_NATIVE_NO_START"],
  ];
  const stable = captureReadback(secretary.profile, "<capture>");
  for (const [fault, stage, reason] of cases)
    await t.test(fault, async (t: TestContext) => {
      t.plan(reason ? 19 : 21);
      const { s, id, current, freeze, root } = await prepare(t, fault, reason);
      const code = "FORMAL_SECRETARY_CAPACITY_BLOCKED";
      const closure = fault === "cleanup";
      const error = await executeSecretary(
        { id, current, freeze },
        "run",
        s,
      ).catch((e: Error) => e);
      t.assert.ok(error instanceof Error);
      if (!(error instanceof Error)) throw Error("unexpected success");
      t.assert.equal(error.message, closure ? "S_STOP_UNCONFIRMED" : code);
      t.assert.deepEqual(target.commands, [
        "start",
        "deliver",
        ...(fault === "guard" ? [] : ["first"]),
        "final",
        "stop",
        "group",
        "pg",
      ]);
      const { data, refs, bytes, read } = inspect(root);
      t.assert.equal(data.failure?.reason, code);
      t.assert.equal(
        data.actions.get(current().actions[1].key)?.dispatch,
        "UNKNOWN",
      );
      t.assert.equal(data.wire.size, 0);
      t.assert.deepEqual(
        data.refs.filter((r) =>
          /^(formal.route|secretary\.(backoff|native-timing|native-result|recovery))$/.test(
            r.source,
          ),
        ),
        [],
      );
      t.assert.deepEqual(
        refs("secretary.wait").map(() => read("wait").command),
        ["deliver"],
      );
      t.assert.equal(refs("formal.endpoint-stopped").length, 1);
      const { generation, instance, budget } = read("boot");
      const roles = stable.map(({ role, empty }, i) => ({
        role,
        raw: budget[i].empty.policy_id,
        stable: empty.policy_id,
      }));
      t.assert.equal(
        read("formal.endpoint-stopped").secretaryPolicy,
        formalDigest({
          version: "capture-budget-v1",
          freeze,
          domain: current().bindings.domain,
          epoch: 1,
          boots: [{ generation, instance, roles }],
        }),
      );
      t.assert.equal(read("termination").confirmed, !closure);
      t.assert.deepEqual([...data.owners], closure ? ["secretary-domain"] : []);
      t.assert.equal(
        read("boot").timer,
        fault === "ack" ? null : fault === "timer",
      );
      const frame = read("block-frame");
      t.assert.deepEqual(frame.wire, []);
      const { effects, fixtureState, resourceReads } = frame;
      t.assert.deepEqual(
        { effects, fixtureState, resourceReads },
        read("effects"),
      );
      t.assert.equal(
        refs("secretary.native-first").length,
        Number(stage === "OBSERVED" || (!!reason && fault !== "pre-read")),
      );
      if (closure) {
        await t.assert.rejects(
          sealFormal(id, freeze, { incomplete: true }),
          /STOP_UNCONFIRMED/,
        );
        t.assert.equal(read("native-error").stage, "capture");
      } else {
        const seal = await sealFormal(id, freeze, { incomplete: true });
        t.assert.equal(
          verifyFormal(root, seal.digest).seal.result,
          "INCOMPLETE",
        );
        t.assert.equal(refs("secretary.final-native").length, 1);
      }
      if (fault === "double") {
        t.assert.ok(error.cause instanceof AggregateError);
        if (!(error.cause instanceof AggregateError)) throw Error("lost cause");
        t.assert.deepEqual(
          error.cause.errors.map((e) => e.message),
          ["STORE", "STORE"],
        );
        t.assert.equal(refs("secretary.recovery-failure").length, 0);
        return;
      }
      const failure = read("recovery-failure");
      if (reason) {
        const expected = {
          state: "CAPACITY_BLOCKED",
          delivery: read("delivery").input.source,
          reason: fault === "pre-read" ? "UNRESOLVED" : reason,
          digest: sha(reason),
        };
        t.diagnostic("M3 " + fault + " " + sha(bytes("recovery-failure")));
        t.assert.equal(bytes("recovery-failure"), JSON.stringify(expected));
      } else {
        t.assert.equal(failure.stage, stage);
        t.assert.equal(failure.timer, read("boot").timer);
        t.assert.deepEqual(
          failure.refs,
          ["delivery", "block", "block-frame", "native-first"].map((n) => {
            const r = refs("secretary." + n)[0];
            return r ? formalDigest(r) : null;
          }),
        );
      }
    });
});
