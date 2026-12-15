/** Full controller rehearsal. Only this test process substitutes product adapters,
 * native isolation and resource discovery. No fixture option is added to the CLI. */
import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import fs from "node:fs";
import { registerHooks } from "node:module";
import http from "node:http";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import type { Schedule } from "../../online/benchmark/measurement/formal/schedule/index.ts";
import type { ExecutionOptions } from "../../online/benchmark/measurement/formal/run.ts";
import type { verifyFormal } from "../../online/benchmark/measurement/formal/journal.ts";

const root = process.env.V3_PRIVATE_PACK;
const full = !!root && process.env.H6_FULL_PRIVATE === "1";
test(
  "diagnostic CLI replays a failed W, an actual H2 stop, two separate calibrations, 798 + 12 keys and eligible regrade",
  { skip: !full },
  async (t) => {
    process.umask(0o077);
    const { repository, sha, writeJSON, read } =
      await import("../../online/benchmark/io.ts");
    assert.equal(
      root,
      path.join(repository, ".local/benchmark/issue8-materials/G"),
    );
    const { scriptedGrader } =
      await import("../../online/benchmark/measurement/v3/grading/index.ts");
    const { pairProfile } =
      await import("../../online/benchmark/measurement/v3/pair.ts");
    const { formalDigest, go } =
      await import("../../online/benchmark/measurement/formal/contract.ts");
    const { formalRoot, exclusive, replay, journal, now } =
      await import("../../online/benchmark/measurement/formal/journal.ts");
    const { executeFormal } =
      await import("../../online/benchmark/measurement/formal/run.ts");
    const { startFormalCapture } =
      await import("../../online/benchmark/measurement/formal/capture.ts");
    const { version } =
      await import("../../online/benchmark/measurement/formal/schedule/index.ts");
    const { materials } =
      await import("../../online/benchmark/measurement/formal/grading/source.ts");
    const { core, selected } =
      await import("../../online/benchmark/measurement/formal/host/core.ts");
    const { area, folder, create } =
      await import("../../online/benchmark/measurement/formal/host/store.ts");
    const { diagnostic } =
      await import("../../online/benchmark/measurement/formal/host/registry.ts");
    const { UNIFORM_SANDBOX_TOOLS, PAGED_RESOURCE_TOOL_V2 } =
      await import("../../online/benchmark/measurement/v2/sandbox-ledger.ts");
    const batch = () => "m-" + randomUUID().slice(0, 16);
    const [w, d, e1, e2] = [batch(), batch(), batch(), batch()];
    const temp = create(batch());
    const remove = (p: string) =>
      t.after(() => fs.rmSync(p, { recursive: true, force: true }));
    remove(temp);
    const registered = new Set<string>();
    for (const b of [w, d, e1, e2]) {
      remove(folder(b));
      remove(path.join(area, "next-" + formalDigest({ parent: b }) + ".json"));
    }
    function retain(id: string) {
      if (registered.has(id)) return;
      registered.add(id);
      remove(formalRoot(id));
      remove(
        path.join(path.dirname(formalRoot(id)), ".stop-" + sha(id) + "-1"),
      );
      remove(path.join(area, "slot-" + formalDigest({ run: id }) + ".json"));
    }
    const controls = scriptedGrader(materials(root!).p.pkg).controls;
    let calibrated = 0,
      grades = 0,
      sends = 0;
    const app = http.createServer(async (req, res) => {
      assert(!req.headers.authorization);
      let wire = "";
      for await (const b of req) wire += b.toString();
      const query = JSON.parse(wire).messages[0].content;
      assert(!query.includes("expected_item_outcomes"));
      let raw = "mock answer";
      if (query === "mock input") sends++;
      else if (query.startsWith("C2 control"))
        raw = controls[calibrated++ % 36].reply.raw;
      else {
        const packet = JSON.parse(query.split("\nPACKET=")[1]);
        assert.equal(packet.items[0].answer, raw);
        raw =
          ++grades === 1
            ? "wrong format"
            : JSON.stringify({
                packet_sha256: query
                  .split("\nPACKET_SHA256=")[1]
                  .split("\n")[0],
                c2_status: "FAIL",
                reason: "fixture",
                results: [
                  {
                    question_id: "q1",
                    abstained: false,
                    assertions: [],
                    facts: packet.items[0].reference_facts.map(
                      (f: { id: string }) => ({
                        id: f.id,
                        verdict: "ABSENT",
                        quote: "",
                        reason: "absent",
                      }),
                    ),
                  },
                ],
              });
      }
      const id = randomUUID();
      const frames = [
        {
          id,
          model: go.model,
          choices: [
            {
              index: 0,
              delta: { role: "assistant", content: raw },
              finish_reason: "stop",
            },
          ],
        },
        {
          id,
          model: go.model,
          choices: [],
          usage: { prompt_tokens: 20, completion_tokens: 5 },
        },
      ];
      res
        .writeHead(200, { "content-type": "text/event-stream" })
        .end(
          frames.map((o) => "data: " + JSON.stringify(o) + "\n\n").join("") +
            "data: [DONE]\n\n",
        );
    });
    app.listen(0, "127.0.0.1");
    await once(app, "listening");
    t.after(() => {
      app.closeAllConnections();
      app.close();
    });
    const endpoint =
      "http://127.0.0.1:" +
      (app.address() as { port: number }).port +
      "/v1/chat/completions";
    const route = { kind: "fixture", endpoint };
    const h = sha("fixture");
    const common = {
      runtime: h,
      adapter: h,
      prompts: h,
      initial: h,
      tools: [...UNIFORM_SANDBOX_TOOLS, PAGED_RESOURCE_TOOL_V2].map(
        (t) => t.name,
      ),
      permissions: ["resource-pages-v2", "task-default"],
    };
    const secretary = {
      ...common,
      profile: pairProfile("secretary", selected.window),
    };
    const prokbot = (variant: "original" | "native-budget-v1") => ({
      ...common,
      runtime: sha(variant),
      profile: pairProfile(
        "prokbot",
        selected.window,
        variant === "original" ? undefined : variant,
      ),
      prokbotBuild: {
        variant,
        fingerprint: sha(variant),
        manifestSha256: h,
        hostImageId: "sha256:" + h,
      },
    });
    const source = { v3: { commit: core }, benchmark: "a".repeat(40) };
    let answered = 0;
    const actual = new Set<string>();
    async function execute(
      options: ExecutionOptions,
      mode: "run" | "resume",
      schedule: Schedule,
    ) {
      const { id } = options;
      retain(id);
      const m = schedule.manifest,
        s = schedule.select(id),
        spec = s.spec;
      assert.deepEqual(spec.route, route);
      const index = m.runs.indexOf(s.row);
      if (mode === "run") {
        assert(!actual.has(id));
        actual.add(id);
      }
      const stopW = m.purpose === "window" && s.row.arm === "secretary";
      const fail =
        m.purpose === "preflight"
          ? index === 2
          : m.purpose === "formal" && index === 4;
      const questions = s.workload.items.filter(
        (i) => i.instrument === "question" && i.deliveryStep,
      );
      const answer =
        m.purpose === "formal" && s.row.arm === "prokbot" && answered < 2
          ? questions[0]
          : undefined;
      if (answer) answered++;
      const failAfter = answer && answered === 1;
      // On wholly unreached questions author H2 fixtures locally. The real host
      // still owns the slot, lease, seal, stop, judge and replay. Only native
      // turns with scripted answers/failures use the full transport below.
      if (
        !fail &&
        !answer &&
        m.purpose !== "window" &&
        !options.pausePreflight &&
        mode === "run"
      ) {
        return exclusive(id, async (dir, check) => {
          const history = replay(dir);
          assert.equal(history.frozen.spec.route.kind, "fixture");
          check();
          const { append, store } = journal(dir, history, () =>
            assert.equal(history.frozen.freeze, options.freeze),
          );
          const { schema, arm, run, sample, repeat } = spec.plan;
          const scope = {
            schema,
            arm,
            run,
            sample,
            repeat,
            freeze: options.freeze,
          };
          const unavailable = {
            reason: "UNOBSERVED",
            detail: "fixture",
          } as const;
          append({ type: "start", recovery: null });
          for (const action of spec.actions) {
            const { phase, sequence, key } = action;
            const save = (dispatch: "RESERVED" | "COMPLETED", state: unknown) =>
              append({
                type: "checkpoint",
                key,
                value: {
                  ...scope,
                  phase,
                  sequence,
                  dispatch,
                  at: now(),
                  state: store(state),
                  watermark: unavailable,
                  evidence: history.refs.slice(history.consumed),
                },
              });
            save("RESERVED", { key, inputSha256: action.inputSha256 });
            if (sequence === spec.actions.length)
              for (const k of m.observations.filter((k) => k.run === id)) {
                append({
                  type: "evidence",
                  ref: {
                    ...scope,
                    phase,
                    sequence,
                    kind: "host",
                    source: "formal.observation",
                    sourceVersion: version,
                    at: now(),
                    watermark: unavailable,
                    session: unavailable,
                    task: unavailable,
                    execution: unavailable,
                    call: unavailable,
                    content: {
                      value: store({
                        key: k.key,
                        conditionSha256: k.conditionSha256,
                        executed: false,
                        observable: false,
                        rolling: null,
                        evidence: [],
                        unavailable: {
                          status: "NOT_TESTED",
                          reason: "SCRIPTED_UNREACHED",
                        },
                      }),
                    },
                  },
                });
              }
            save("COMPLETED", { fixture: true });
          }
          append({ type: "exit", state: "FINISHED" });
          check();
          return { paused: false };
        });
      }
      return executeFormal(
        {
          ...options,
          current: () => spec,
          recover: async (p) => ({
            cursor: p.cursor,
            head: p.head.digest,
            process: "STOPPED",
            effects: "RECONCILED",
            domain: spec.bindings.domain,
            evidenceSha256: h,
          }),
        },
        mode,
        async (run) => {
          while (run.cursor() < spec.actions.length && !run.stopping()) {
            const i = run.cursor(),
              step = s.workload.steps[i];
            await run.step(step, async () => {
              const pos = {
                phase: step.phase,
                sequence: i + 1,
                kind: "host" as const,
                sourceVersion: version,
              };
              const record = (source: string, value: unknown) =>
                run.record({ ...pos, source }, value);
              if (
                m.purpose === "window" &&
                i === 0 &&
                s.row.arm === "prokbot"
              ) {
                record("prokbot.start", { project: id });
                record("prokbot.stop", {
                  project: id,
                  stopped: true,
                  counts: { containers: 0, networks: 0 },
                });
                record("prokbot.closed", { project: id, stopped: true });
              }
              if ((stopW && i === 1) || i + 1 === answer?.deliveryStep) {
                const capture = await startFormalCapture({
                  run,
                  position: () => pos,
                  assertWire: () => {},
                });
                try {
                  const res = await fetch(capture.endpoint, {
                    method: "POST",
                    headers: {
                      authorization: "Bearer " + capture.token,
                      "content-type": "application/json",
                    },
                    body: JSON.stringify({
                      model: go.model,
                      messages: [{ role: "user", content: "mock input" }],
                      stream: true,
                      stream_options: { include_usage: true },
                      thinking: { type: "disabled" },
                      ...(stopW ? {} : { reasoning_effort: "none" }),
                      max_tokens: stopW ? 8192 : 4096,
                    }),
                  });
                  assert.equal(res.status, 200);
                  await res.text();
                } finally {
                  await capture.close();
                }
              }
              if (stopW && i === 2) throw Error("FORMAL_FIXTURE_FAILED");
              if ((fail && i === 1) || i === spec.actions.length - 1) {
                for (const k of m.observations.filter(
                  (k) => k.run === id && k.qid !== answer?.qid,
                ))
                  record("formal.observation", {
                    key: k.key,
                    conditionSha256: k.conditionSha256,
                    executed: false,
                    observable: false,
                    rolling: null,
                    evidence: [],
                    unavailable: {
                      status: "NOT_TESTED",
                      reason: "SCRIPTED_UNREACHED",
                    },
                  });
                if (fail || failAfter) throw Error("FORMAL_FIXTURE_FAILED");
              }
              if (answer && answer.deliveryStep === i + 1) {
                const k = m.observations.find(
                  (k) => k.run === id && k.qid === answer.qid,
                )!;
                const messages = [{ text: "mock answer" }];
                const delivery = record("prokbot.delivery", {
                  ack: { messages },
                });
                const evidence = record("prokbot.answer", {
                  messages,
                  delivery,
                  answer: "mock answer",
                });
                record("formal.observation", {
                  key: k.key,
                  conditionSha256: k.conditionSha256,
                  executed: true,
                  observable: true,
                  rolling: 0,
                  evidence: [evidence],
                  answer: "mock answer",
                });
                return { state: { messages } };
              }
              return { state: { fixture: true } };
            });
          }
          return { paused: run.cursor() < spec.actions.length };
        },
      );
    }

    const fake = {
      executeSecretary: execute,
      executeProkbot: execute,
      sourceFingerprint: () => ({
        ...source,
        sha256: sha(JSON.stringify(source)),
      }),
      capacities: () => [
        { ...selected, peak: { headroom: 1, x: 189999, lowerBound: 199999 } },
      ],
      prokbotSettings: prokbot,
      secretaryInputs: () => () => secretary,
      dependencies: () => [],
      inspectIsolation: (v: ReturnType<typeof verifyFormal>) => {
        if (v.failure && v.failure.reason !== "FORMAL_FIXTURE_FAILED")
          throw Error("Unexpected product fixture error " + v.failure.reason);
        assert.equal(v.frozen.spec.route.kind, "fixture");
        return {
          safe: true,
          blockers: [],
          calls: [],
          bound: 0,
          returned: v.ids.size ? "UNKNOWN" : null,
          meters: { complete: v.ids.size },
          effects: null,
        };
      },
      wireAudit: () => ({
        calls: [],
        roles: [],
        returned: "UNKNOWN",
        approvals: [],
      }),
      requestPressures: () => ({ missing: [], peak: { headroom: 1 } }),
      auditArm: () => ({ issues: [] }),
    };
    const fakes: Record<string, string[]> = {
      "/formal/secretary/index.ts": ["executeSecretary"],
      "/formal/prokbot/index.ts": ["executeProkbot", "prokbotSettings"],
      "/formal/prokbot/settings.ts": ["prokbotSettings"],
      "/formal/secretary/settings.ts": ["secretaryInputs"],
      "/formal/secretary/inventory.ts": ["dependencies"],
      "/formal/host/core.ts": ["capacities"],
      "/formal/host/isolation.ts": ["inspectIsolation"],
      "/formal/host/audit.ts": ["wireAudit", "requestPressures", "auditArm"],
      "/v3/source.ts": ["sourceFingerprint"],
    };
    const fixture = Symbol.for("B7-test");
    Reflect.set(globalThis, fixture, fake);
    const hooks = registerHooks({
      resolve(s, ctx, next) {
        const result = next(s, ctx);
        if (result.url.endsWith("/formal/host/work.ts")) {
          // Keep the fixture independent of concurrent edits to the unpublished
          // native adapters. The full H6 inventory is covered by native rehearsal.
          const original = JSON.stringify(result.url + "?product-test");
          const code =
            "export * from " +
            original +
            "; import * as m from " +
            original +
            ";export const conditions=(...a)=>({...m.conditions(...a),tooling:'" +
            h +
            "'})" +
            ";export const stage=(...a)=>{const st=m.stage(...a);return {...st,current:id=>st.schedule.select(id).spec}}";
          return {
            shortCircuit: true,
            url: "data:text/javascript," + encodeURIComponent(code),
          };
        }
        for (const [suffix, names] of Object.entries(fakes)) {
          if (!result.url.endsWith(suffix)) continue;
          const code =
            "export * from " +
            JSON.stringify(result.url + "?product-test") +
            ";export const {" +
            names.join(",") +
            "}=globalThis[Symbol.for('B7-test')];";
          return {
            shortCircuit: true,
            url: "data:text/javascript," + encodeURIComponent(code),
          };
        }
        return result;
      },
    });
    t.after(() => {
      hooks.deregister();
      Reflect.deleteProperty(globalThis, fixture);
    });
    const { formalCommand } =
      await import("../../online/benchmark/measurement/formal/host/index.ts");
    const cli = (...args: string[]): Promise<any> =>
      formalCommand(["diagnostic", ...args]);
    const config = (name: string, value: object) => {
      const file = path.join(temp, name + ".json");
      writeJSON(file, value);
      return file;
    };
    const pins = (b: string, n: string) =>
      JSON.parse(read(path.join(folder(b), n + ".json")).toString());
    const lane = (mode: "work" | "judge" | "disabled") => {
      process.env.BENCHMARK_DISABLE_TARGET = "1";
      process.env.BENCHMARK_DISABLE_JUDGE = "1";
      if (mode === "work") delete process.env.BENCHMARK_DISABLE_TARGET;
      if (mode === "judge") delete process.env.BENCHMARK_DISABLE_JUDGE;
    };
    const { credential, ...example } = JSON.parse(
      read(path.join(repository, "examples/formal/window.json")).toString(),
    );
    const file = config(w, {
      ...example,
      coreRoot: repository,
      route,
      batch: w,
    });
    lane("work");
    retain(w + "-stock.window.W-prokbot");
    retain(w + "-pair.window.W-secretary");
    retain(w + "-pair.window.W-prokbot");
    assert.equal(
      ((await formalCommand(["stock", "--config", file])) as any).status,
      "STOCK_CHECKED",
    );
    const stopped = (await formalCommand(["resume", "--run", w])) as any;
    assert.equal(stopped.status, "INCOMPLETE");
    assert.equal(stopped.first.reason, "FORMAL_FIXTURE_FAILED");
    const status = (await formalCommand(["status", "--run", w])) as any;
    assert.equal(status.runs[2].state, "UNSENT");
    lane("disabled");
    assert.equal(
      (
        (await formalCommand([
          "window-report",
          "--run",
          w,
          "--sha256",
          stopped.seal,
        ])) as any
      ).status,
      "INCOMPLETE",
    );
    lane("work");
    const parent = {
      batch: w,
      header: status.header,
      stock: status.runs[0].seal,
      arms: [stopped.seal],
      verdict: stopped.seal,
    };
    const wc = {
      version: diagnostic,
      purpose: "diagnostic-window",
      batch: d,
      parent,
    };
    await assert.rejects(
      cli(
        "window",
        "--config",
        config("wrong", { ...wc, parent: { ...parent, header: h } }),
      ),
    );
    const wd = await cli("window", "--config", config(d, wc));
    assert.equal(wd.dispatched, 1);
    assert.equal(wd.rows[0].status, "FAIL");
    assert.equal(wd.rows[1].status, "PASS");
    await assert.rejects(formalCommand(["resume", "--run", w]));
    assert(!fs.existsSync(formalRoot(w + "-pair.window.W-prokbot")));
    lane("disabled");
    assert.equal(
      (await cli("window-report", "--run", d, "--sha256", wd.digest)).safe,
      true,
    );
    const first = config(e1, {
      version: diagnostic,
      batch: e1,
      purpose: "diagnostic-preflight",
      judge: null,
      parent: { batch: d, digest: wd.digest },
    });
    lane("work");
    const paused = await cli("preflight", "--config", first);
    assert.equal(paused.status, "PAUSED");
    assert.equal((await cli("status", "--run", e1)).pending[0].state, "PAUSED");
    const sealed = await cli("resume", "--run", e1);
    assert.equal(sealed.keys, 56);
    assert.equal(sealed.interventions.length, 1);
    async function grade(b: string, phase: string) {
      lane("judge");
      const id = pins(b, "work-manifest").schedule;
      const batchHash = formalDigest({
        version,
        purpose: b === e1 ? "preflight" : "formal",
        batch: b,
        schedule: id,
      });
      retain(
        "h5-" +
          (phase === "controls" ? "calibration" : phase) +
          "-" +
          batchHash,
      );
      return cli(
        "grade",
        "--run",
        b,
        ...(phase === "regrade"
          ? ["--regrades", "eligible"]
          : ["--phase", phase]),
      );
    }
    const pre = await grade(e1, "controls");
    assert.equal(pre.passed, 42);
    assert(pre.receipt);
    assert(!("ready" in pre));
    lane("work");
    const final = {
      version: diagnostic,
      batch: e2,
      purpose: "diagnostic-formal",
      parent: { batch: e1, digest: pre.receipt },
    };
    await assert.rejects(
      cli(
        "prepare",
        "--config",
        config("bad", { ...final, parent: { batch: e1, digest: h } }),
      ),
    );
    const prepared = await cli("prepare", "--config", config(e2, final));
    assert.equal(prepared.planned.runs, 216);
    let terminal = await cli("run", "--run", e2);
    while (terminal.status === "PAUSED_FOR_REVIEW")
      terminal = await cli("resume", "--run", e2, "--ack", terminal.sha256);
    assert.equal(terminal.keys, 798);
    assert.equal(terminal.planned.cross, 12);
    assert.equal((await grade(e2, "controls")).passed, 42);
    assert.equal(calibrated, 72);
    const scored = await grade(e2, "grade");
    assert.equal(scored.status, "COMPLETE");
    const review = await grade(e2, "regrade");
    assert.equal(review.status, "COMPLETE");
    assert.equal(grades, 3);
    const report = pins(e2, "judge-regrade-report");
    assert.equal(report.rows.length, 810);
    assert.equal(
      report.rows.filter((r: any) => r.answerSha256 && r.status === "FAIL")
        .length,
      2,
    );
    assert.equal(sends, 3);
    lane("disabled");
    for (const b of [e1, e2]) {
      const out = path.join(repository, ".local/benchmark/exports", b);
      remove(out);
      const result = await cli("export", "--run", b, "--out", out);
      assert.equal(result.status, "DIAGNOSTIC_ONLY");
      const args = ["report", "--bundle", out, "--sha256", result.sha256];
      const rebuilt = await cli(...args);
      assert.deepEqual(rebuilt, result);
      assert.equal(result.sealedKeys, b === e1 ? 56 : 798);
      await assert.rejects(formalCommand(args));
      fs.appendFileSync(path.join(out, "controls.json"), " ");
      await assert.rejects(cli(...args), /REPORT_REPLAY/);
    }
    assert.equal(actual.size, 3 + 12 + 216);
  },
);
