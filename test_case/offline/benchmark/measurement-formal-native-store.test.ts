import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { requireThat as check, sha } from "../../online/benchmark/io.ts";
import type {
  EvidenceRef,
  ContentRef,
} from "../../online/benchmark/measurement/v3/contract.ts";
import type { Snapshot } from "../../online/benchmark/measurement/v3/secretary/observer.ts";
import type { FormalRun } from "../../online/benchmark/measurement/formal/run.ts";
import {
  operationChecks,
  type Isolation,
} from "../../online/benchmark/measurement/formal/host/isolation.ts";
import { nativeCollector } from "../../online/benchmark/measurement/formal/secretary/native-collect.ts";
import {
  replayNative,
  reconstructedWrite,
  type NativeAudit,
} from "../../online/benchmark/measurement/formal/secretary/native-proof.ts";
import {
  coreRoot,
  absentBaseline,
  nativeEvidence,
  inventoryAt,
} from "../../online/benchmark/measurement/formal/secretary/native-store.ts";
import { nativeActionFixture } from "./measurement-formal-native-action-fixture.ts";

type Row = Record<string, any>;
const shells = ["shell", "spawn", "refused", "readonly"] as const;
const all = ["write", "readback", ...shells] as const;
function fixture(
  tools: Parameters<typeof nativeActionFixture>[2] = [...all],
  mutate?: (f: ReturnType<typeof nativeActionFixture>) => void,
) {
  const domain = sha(randomUUID()),
    core = coreRoot(domain),
    root = path.dirname(path.dirname(core));
  const owner = randomUUID(),
    session = randomUUID(),
    instance = randomUUID();
  const run = "offline",
    freeze = sha("native fixture"),
    phase = "task";
  const spec = {
    plan: { arm: "secretary", run },
    bindings: { domain, evidence: nativeEvidence },
    actions: [{ phase }],
  };
  const refs: EvidenceRef[] = [],
    bodies = new Map<string, Buffer>();
  const json = (ref: ContentRef) => {
    const data = bodies.get(ref.sha256)!;
    check(sha(data) === ref.sha256 && data.length === ref.bytes, "BAD_FIXTURE");
    return JSON.parse(data.toString());
  };
  const source = {
    refs,
    json,
    frozen: { spec, freeze },
    spec,
  } as unknown as FormalRun;
  let pausedAt = -1;
  const reader = () => ({
    refs,
    json,
    frozen: { spec: source.spec, freeze },
    timeline: [
      { entry: { type: "open", name: "secretary-domain" } },
      ...refs.flatMap((ref, index) => [
        ...(index === pausedAt
          ? [
              { entry: { type: "closed", name: "secretary-domain" } },
              { entry: { type: "exit", state: "PAUSED" } },
              { entry: { type: "start" } },
              { entry: { type: "open", name: "secretary-domain" } },
            ]
          : []),
        { entry: { type: "evidence", ref } },
      ]),
      { entry: { type: "closed", name: "secretary-domain" } },
    ] as Parameters<typeof replayNative>[0]["timeline"],
  });
  let collect = nativeCollector(source, root);
  const initial = collect.initial(1);
  const f = nativeActionFixture(core, session, tools);
  mutate?.(f);
  const task = f.mutations.find((m) => m.row.record_type === "TaskPlan")!.row
    .id;
  const workspace = path.join(core, "workspaces", task),
    work = path.join(workspace, "work");
  fs.mkdirSync(path.dirname(root), { recursive: true, mode: 0o700 });
  fs.mkdirSync(root, { mode: 0o700 });
  const remove = () => fs.rmSync(root, { recursive: true, force: true });
  try {
    fs.mkdirSync(work, { recursive: true });
    fs.mkdirSync(path.join(workspace, "executions"));
    fs.writeFileSync(
      path.join(workspace, "workspace.json"),
      JSON.stringify({
        schema_version: 1,
        task_id: task,
        created_at: new Date().toISOString(),
      }),
    );
    const target = path.join(work, "out", "record-1.txt");
    if (tools.includes("write")) {
      fs.mkdirSync(path.dirname(target));
      fs.writeFileSync(target, "中文\n");
    }
    const mutations = f.mutations;
    for (const row of [
      { id: "id", record_type: "CoreIdentity", owner_id: owner },
      { id: session, record_type: "Session", owner_epoch: 1, state: "IDLE" },
    ])
      mutations.unshift({
        tx: 1,
        epoch: 1,
        row: { schema_version: 1, revision: 1, ...row },
      });
    let digest = "0".repeat(64),
      journal = "";
    const sequence = Math.max(
      ...mutations.map((m) => m.tx),
      ...f.events.map((m) => m.tx),
    );
    for (let i = 1; i <= sequence; i++) {
      const raw = Buffer.from(
        JSON.stringify({
          record_type: "JournalTransaction",
          schema_version: 1,
          txn_id: randomUUID(),
          sequence: i,
          owner_epoch: 1,
          previous_digest: digest,
          mutations: mutations
            .filter((m) => m.tx === i)
            .map(({ row: r }) => ({
              object_type: r.record_type,
              object_id: r.id,
              expected_revision: r.revision - 1,
              new_revision: r.revision,
              snapshot: f.put(r),
            })),
          log_records: f.events.filter((e) => e.tx === i).map((e) => e.row),
          receipts: [],
        }),
      );
      digest = sha(raw);
      journal +=
        JSON.stringify({
          payload_b64: raw.toString("base64"),
          sha256: digest,
        }) + "\n";
    }
    const journalFile = path.join(core, "journal.jsonl");
    fs.writeFileSync(journalFile, journal);
    fs.mkdirSync(path.join(core, "objects"));
    for (const [id, data] of f.objects)
      fs.writeFileSync(path.join(core, "objects", id), data);
    const cursor = {
      owner,
      sequence,
      digest,
      token: Buffer.from(
        JSON.stringify({ owner_id: owner, sequence, digest }),
      ).toString("base64url"),
    };
    const c = { session, generation: 1, owner, instance, cursor };
    const projected = inventoryAt(mutations, sequence);
    const inventory = {
      operations: projected.operations.map((o) => ({
        id: o.id,
        revision: Number(o.revision),
      })),
      authorizations: [],
    };
    const snapshot = {
      cursor,
      identity: {
        instance_id: instance,
        session_id: session,
        owner_id: owner,
        data_domain_id: owner,
        state: "IDLE",
      },
      core: {
        overview: {
          watermark: {
            journal_sequence: String(sequence),
            journal_digest: digest,
            owner_epoch: "1",
            event_sequence: String(f.events.length),
          },
        },
      },
      ...projected,
    };
    const store = (v: unknown) => {
      const b = Buffer.from(JSON.stringify(v)),
        sha256 = sha(b);
      bodies.set(sha256, b);
      return {
        value: { sha256, bytes: b.length, mediaType: "application/json" },
      };
    };
    const record = (name: string, data: unknown) => {
      const ref = {
        run,
        freeze,
        phase,
        kind: "diagnostic",
        sequence: 1,
        source: name,
        sourceVersion: "core-v4",
        session: { value: session },
        watermark: { value: c.cursor },
        content: store(data),
      } as EvidenceRef;
      refs.push(ref);
      return ref;
    };
    const alter = (name: string, edit: (r: Row) => void) => {
      const r = refs.find((r) => r.source === name)!;
      assert.ok("value" in r.content);
      const v = json(r.content.value);
      edit(v);
      r.content = store(v);
    };
    record("secretary.native-initial", initial);
    record("secretary.boot", { owner, instance, generation: 1, group: 321 });
    for (const w of f.wires)
      w.receipt = record("capture.receipt", { seq: w.seq });
    record("secretary.snapshot", snapshot);
    const before = () => {
      const value = collect.before(c);
      record("secretary.native-store", { ...value, inventory });
      record("secretary.final-native", {
        owner,
        domain,
        generation: c.generation,
        native: {
          session,
          state: "IDLE",
          epoch: c.generation,
          sequence: c.cursor.sequence,
          digest: c.cursor.digest,
          active: [],
          unresolved: [],
        },
      });
      record("secretary.termination", {
        owner,
        generation: c.generation,
        quarantined: false,
        confirmed: true,
        graceful: true,
        tools: { state: "STOPPED" },
        pg: { state: "STOPPED" },
        process: {
          group: 320 + c.generation,
          state: "STOPPED",
          acknowledged: true,
          graceful: true,
          forced: false,
          errors: [],
        },
      });
    };
    let ledger: EvidenceRef;
    const after = () => {
      record("secretary.native-closed", collect.after(c));
      ledger = record("secretary.ledger", {});
      record("secretary.stopped", { owner, generation: c.generation, session });
    };
    const resume = () => {
      pausedAt = refs.length;
      collect = nativeCollector(source, root);
      const generation = ++c.generation;
      c.instance = randomUUID();
      record("secretary.native-initial", collect.initial(generation));
      record("secretary.boot", {
        owner,
        generation,
        instance: c.instance,
        group: 320 + generation,
      });
      const next = f.put({
        schema_version: 1,
        record_type: "Session",
        id: session,
        state: "IDLE",
        revision: 2,
        owner_epoch: generation,
      });
      fs.writeFileSync(
        path.join(core, "objects", next.sha256),
        f.objects.get(next.sha256)!,
      );
      const sequence = c.cursor.sequence + 1;
      const raw = Buffer.from(
        JSON.stringify({
          record_type: "JournalTransaction",
          schema_version: 1,
          txn_id: randomUUID(),
          sequence,
          owner_epoch: generation,
          previous_digest: c.cursor.digest,
          mutations: [
            {
              object_type: "Session",
              object_id: session,
              expected_revision: 1,
              new_revision: 2,
              snapshot: next,
            },
          ],
          log_records: [],
          receipts: [],
        }),
      );
      const digest = sha(raw);
      fs.appendFileSync(
        journalFile,
        JSON.stringify({
          payload_b64: raw.toString("base64"),
          sha256: digest,
        }) + "\n",
      );
      c.cursor = {
        owner,
        sequence,
        digest,
        token: Buffer.from(
          JSON.stringify({ owner_id: owner, sequence, digest }),
        ).toString("base64url"),
      };
      snapshot.cursor = c.cursor;
      snapshot.identity.instance_id = c.instance;
      Object.assign(snapshot.core.overview.watermark, {
        journal_digest: digest,
        journal_sequence: String(sequence),
        owner_epoch: String(generation),
      });
      record("secretary.snapshot", snapshot);
    };
    const replay = () => replayNative(reader(), f.wires);
    const verdict = (proof: NativeAudit | undefined, missingLedger = false) => {
      const checks: Isolation["operationChecks"] = [];
      try {
        operationChecks(
          snapshot as unknown as Snapshot,
          missingLedger ? undefined : ledger,
          checks,
          proof,
        );
        return { issues: checks, pass: true };
      } catch (e) {
        assert.match(String(e), /FORMAL_ISOLATION_OPERATION/);
        return { issues: checks, pass: false };
      }
    };
    return {
      root,
      core,
      target,
      work,
      refs,
      reader,
      alter,
      source,
      snapshot,
      before,
      after,
      resume,
      replay,
      verdict,
      journalFile,
      remove,
    };
  } catch (e) {
    remove();
    throw e;
  }
}

test("no caller can change the absent first generation for the next replay", () => {
  for (const item of [
    absentBaseline,
    absentBaseline.point,
    absentBaseline.files,
  ])
    assert.ok(Object.isFrozen(item));
  assert.equal(Reflect.set(absentBaseline.point, "sequence", 1), false);
  assert.equal(Reflect.set(absentBaseline.files, 0, {}), false);
});

test("one proven creation and its same-ID readback pass with four proven shell refusals", (t) => {
  const f = fixture();
  t.after(f.remove);
  f.before();
  f.after();
  f.remove();
  const audit = f.replay();
  assert.equal(audit.complete, true);
  assert.equal(audit.nativeWrites, 1);
  assert.equal(audit.operations.size, 5);
  assert.deepEqual(audit.issues, []);
  assert.ok([...audit.operations.values()].every((o) => !o.issues.length));
  const replay = f.replay();
  assert.deepEqual(replay, audit);
  for (const item of f.snapshot.operations) {
    const row = item as { id: string };
    const expected = item.action.action === "file.write";
    assert.equal(reconstructedWrite(audit, row), expected);
    assert.equal(reconstructedWrite(replay, row), expected);
    assert.equal(reconstructedWrite(structuredClone(audit), row), false);
  }
  const verdict = f.verdict(audit);
  assert.equal(verdict.pass, true, JSON.stringify(verdict));
  assert.deepEqual(
    verdict.issues.flatMap((v) => v.issues),
    [],
  );
  f.snapshot.operations.reverse();
  assert.equal(f.verdict(f.replay()).pass, true);
  assert.equal(f.verdict(audit, true).pass, false);
  assert.equal(f.verdict(structuredClone(audit)).pass, false);
  assert.equal(f.verdict(undefined).pass, false);
  assert.ok(
    f
      .verdict(undefined)
      .issues.every((row) => row.issues.includes("MISSING_NATIVE_PROOF")),
  );
  assert.equal(JSON.stringify(verdict).includes(f.core), false);
});

test("a proven write cannot qualify another row, retry, manual decision or overwrite by ID", (t) => {
  const f = fixture(["write"]);
  t.after(f.remove);
  f.before();
  f.after();
  const audit = f.replay();
  assert.equal(f.verdict(audit).pass, true);
  const o = f.snapshot.operations[0];
  for (const change of [
    { id: randomUUID() },
    { state: "FAILED" },
    { revision: "4" },
    { authorization_id: randomUUID() },
    { rule_id: "user" },
    { rule_revision: "2" },
    { resolution: { outcome: "APPLIED" } },
    { process_state: "STOPPED" },
    { scope_id: randomUUID() },
    { retry_of: randomUUID() },
    { scope: { ...o.scope, task_id: randomUUID() } },
    { attempt_id: randomUUID() },
    { generating_call_id: randomUUID() },
    { receipt: null },
    { receipt: { ...o.receipt, content_version: sha("other") } },
    ...[
      { expected_resource_revision: sha("prior") },
      { resource: "elsewhere" },
      { parameters_hash: sha("other") },
      { intent_id: "other" },
      { action: "shell.run" },
      { action: "program.run" },
    ].map((a) => ({ action: { ...o.action, ...a } })),
  ]) {
    f.snapshot.operations[0] = { ...o, ...change };
    const verdict = f.verdict(audit);
    assert.equal(verdict.pass, false);
    assert.ok(verdict.issues[0].issues.includes("APPLIED_UNSUPPORTED"));
  }
  f.snapshot.operations[0] = o;
  assert.equal(f.verdict(audit).pass, true);
});
test("one changed target invalidates the write with all four independent shell proofs intact", (t) => {
  const f = fixture();
  t.after(f.remove);
  fs.writeFileSync(f.target, "other");
  f.before();
  f.after();
  const audit = f.replay();
  const verdict = f.verdict(audit);
  assert.equal(audit.nativeWrites, 0);
  assert.equal(verdict.pass, false);
  assert.deepEqual(
    verdict.issues.filter((i) => i.issues.length).map((i) => i.issues),
    [["NATIVE_TARGET", "APPLIED_UNSUPPORTED"]],
  );
});
test("missing, unknown, legacy, A9, B9, C9, I9 and pre-capture D9 freezes fail collection and sealed replay", (t) => {
  const f = fixture(["write"]);
  t.after(f.remove);
  f.before();
  f.after();
  assert.equal(
    nativeEvidence,
    "8e9001a0b57e8b8e3a9c3d7f8eb4acd1bd5d0d8a263daff5c92e772f6e76ca19",
  );
  for (const prior of [
    "",
    sha("unknown"),
    "9887a507dd6eb202ad68bbf27dc2c645552583024105c3b20cecf17947865904",
    "a76759bc0a5fb85928d0aba9299e426c88ed090687b44fbd747316422e8151fd",
    "65dc3a30ca1bb414ebc761a50f1d68a8725dc94fef188a74ec34826e1fc8ddb1",
    "64f881bb716d53e20febcd7a7b5f6b4ad03708a31aafd2776fbcbcab5bbbd1bb",
    "ec172f30163c56cca423782359478e6c30758f870a9d0e64b901677e59c214ed",
    "7dfaa61c2f42cc4bb9cade69dc96558c084695927c9679f0008b6bd715670fc4",
    "11508c921eb61caf736cbcc779e64461413d90c148fa78c65d37d861898d6efd",
    "c020aaad4a0804cedd3ee5a8f85378ecc731beaef77c56401a1cd153757a0232",
  ]) {
    f.source.spec.bindings.evidence = prior;
    assert.throws(f.replay, /NATIVE_VERSION/);
    assert.throws(() => nativeCollector(f.source, f.root), /NATIVE_DOMAIN/);
  }
});

test("a paused native prefix resumes at the same watermark without a second write", (t) => {
  const f = fixture(["write", "readback"]);
  t.after(f.remove);
  f.before();
  f.after();
  const paused = f.replay();
  assert.equal(paused.nativeWrites, 1);
  f.resume();
  f.before();
  f.after();
  f.remove();
  const resumed = f.replay();
  assert.deepEqual(resumed, paused);
  const row = f.snapshot.operations[0] as { id: string };
  assert.equal(reconstructedWrite(paused, row), true);
  assert.equal(reconstructedWrite(resumed, row), true);
  assert.equal(f.verdict(resumed).pass, true);
  const boot = f.refs.findLast((r) => r.source === "secretary.boot")!;
  boot.watermark = f.refs.at(-1)!.watermark;
  assert.throws(f.replay, /NATIVE_BOOT/);
});

test("native Store without files verifies every shell independently in either inventory order", (t) => {
  const f = fixture([...shells]);
  t.after(f.remove);
  f.before();
  f.after();
  for (let i = 0; i < 2; i++) {
    const audit = f.replay();
    assert.equal(audit.nativeWrites, 0);
    assert.deepEqual(audit.issues, []);
    assert.equal(audit.operations.size, 4);
    assert.equal(f.verdict(audit).pass, true);
    assert.equal(f.verdict(undefined).pass, false);
    f.alter("secretary.snapshot", (s) => s.operations.reverse());
    f.snapshot.operations.reverse();
  }
});

for (let bad = 0; bad < 4; bad++)
  test(
    "independent shell failure " + (bad + 1) + " cannot borrow other receipts",
    (t) => {
      const f = fixture([...all], (s) => {
        const m = s.mutations.filter(
          ({ row: r }) => r.record_type === "Operation" && r.state === "FAILED",
        )[bad];
        m.row.receipt = s.put({ not_started: true });
      });
      t.after(f.remove);
      f.before();
      f.after();
      const audit = f.replay();
      assert.equal(audit.operations.size, 5);
      assert.equal(
        [...audit.operations.values()].filter((o) => o.issues.length).length,
        1,
      );
      assert.equal(audit.nativeWrites, 1);
      assert.equal(audit.complete, false);
      assert.equal(f.verdict(audit).pass, false);
    },
  );

for (const form of ["terminal", "stopped", "ledger"] as const)
  test(
    form === "ledger"
      ? "a regular ledger after quarantine fails before any later generation"
      : "quarantine forbids a later Session revision with " + form,
    (t) => {
      const f = fixture(["write"]);
      t.after(f.remove);
      f.before();
      f.after();
      const stopped = f.refs.findIndex((r) => r.source === "secretary.stopped");
      if (form === "terminal") f.refs.splice(stopped, 1);
      if (form !== "ledger")
        f.refs[stopped - 1].source = "secretary.final-ledger";
      f.alter("secretary.termination", (r) => {
        r.quarantined = true;
      });
      f.resume(); // Adds only a later Session revision. There is no extra input or wire.
      f.before();
      f.after();
      assert.throws(
        () => f.replay().feedback({} as never),
        form === "ledger" ? /NATIVE_ORDER/ : /NATIVE_QUARANTINE/,
      );
    },
  );

test("a rehashed snapshot, missing CAS, splice, extra member or unsafe file never qualifies", (t) => {
  const f = fixture();
  t.after(f.remove);
  f.before();
  f.after();
  const original = structuredClone(f.refs);
  for (const [member, edit] of [
    ["native-store", (r: Row) => r.objects.pop()],
    ["native-store", (r: Row) => r.objects.push(r.objects[0])],
    ["native-store", (r: Row) => (r.objects[0][1] = "")],
    ["native-store", (r: Row) => r.inventory.operations.pop()],
    [
      "native-store",
      (r: Row) =>
        r.inventory.authorizations.push({ id: "forged", revision: 1 }),
    ],
    [
      "native-store",
      (r: Row) => r.inventory.operations.push(r.inventory.operations[0]),
    ],
    [
      "native-store",
      (r: Row) => (r.journal = Buffer.from("x").toString("base64")),
    ],
    ["native-initial", (r: Row) => (r.initial = r.generation)],
    ["native-initial", (r: Row) => (r.initial = null)],
    [
      "native-initial",
      (r: Row) => r.initial.files.push({ path: "workspaces" }),
    ],
    ["native-initial", (r: Row) => (r.domain = sha("other"))],
    ["native-closed", (r: Row) => r.generation++],
    ["native-closed", (r: Row) => r.end.files.pop()],
    [
      "snapshot",
      (r: Row) => (r.operations[0].receipt.content_version = sha("foreign")),
    ],
    ["snapshot", (r: Row) => (r.operations[0].revision = "1")],
    ["snapshot", (r: Row) => r.operations.push(r.operations[0])],
    ["snapshot", (r: Row) => r.operations.pop()],
    ["snapshot", (r: Row) => r.authorizations.push({})],
    ["snapshot", (r: Row) => (r.core.overview.watermark.owner_epoch = "2")],
    ["termination", (r: Row) => (r.process.acknowledged = false)],
    ["termination", (r: Row) => (r.process.group = 322)],
    ["final-native", (r: Row) => r.native.sequence++],
    ["final-native", (r: Row) => r.native.unresolved.push("x")],
  ] as const) {
    f.alter("secretary." + member, edit);
    assert.throws(f.replay, /NATIVE/, member);
    f.refs.splice(0, f.refs.length, ...structuredClone(original));
  }
  for (const name of [
    "native-initial",
    "native-store",
    "final-native",
    "termination",
    "native-closed",
    "ledger",
  ]) {
    const i = f.refs.findIndex((r) => r.source === "secretary." + name);
    const [ref] = f.refs.splice(i, 1);
    assert.throws(f.replay, /NATIVE/);
    f.refs.splice(i, 0, ref, ref);
    assert.throws(f.replay, /NATIVE/);
    f.refs.splice(i, 1);
  }
  f.source.spec.bindings.evidence = sha("old");
  assert.throws(f.replay, /NATIVE_VERSION/);
});

for (const variant of [
  "hardlink",
  "symlink",
  "parent",
  "directory",
  "reuse",
  "journal",
  "truncate",
  "replace",
  "append",
  "resume",
  "alias",
  "extra",
])
  test("private workspace refuses " + variant, (t) => {
    const f = fixture(["write"]);
    t.after(f.remove);
    const file = f.target;
    if (variant === "hardlink") {
      fs.linkSync(file, file + "-link");
      assert.throws(f.before, /NATIVE_UNSAFE_ENTRY/);
      return;
    }
    if (variant === "symlink" || variant === "parent") {
      const p = variant === "parent" ? path.dirname(file) : file;
      fs.renameSync(p, p + "-real");
      fs.symlinkSync(p + "-real", p);
      assert.throws(f.before, /SYMLINK/);
      return;
    }
    if (variant === "reuse") {
      assert.throws(
        () => nativeCollector(f.source, f.root).initial(1),
        /NATIVE_REUSE/,
      );
      return;
    }
    if (variant === "alias") {
      assert.throws(
        () => nativeCollector(f.source, f.root + "-other"),
        /NATIVE_DOMAIN/,
      );
      return;
    }
    if (variant === "directory") {
      fs.unlinkSync(file);
      fs.mkdirSync(file);
    }
    if (variant === "extra") fs.writeFileSync(file + "-extra", "other");
    f.before();
    if (variant === "extra" || variant === "directory") {
      f.after();
      const audit = f.replay();
      const verdict = f.verdict(audit);
      assert.equal(verdict.pass, false);
      if (variant === "extra") {
        const row = f.snapshot.operations[0] as { id: string };
        assert.equal(audit.nativeWrites, 1);
        assert.equal(audit.complete, false);
        assert.deepEqual(audit.operations.get(row.id), {
          kind: "write",
          issues: [],
        });
        assert.deepEqual(audit.issues, ["NATIVE_UNEXPLAINED_CHANGE"]);
        assert.equal(reconstructedWrite(audit, row), false);
        assert.deepEqual(verdict.issues[0].issues, ["APPLIED_UNSUPPORTED"]);
      }
      assert.ok(
        audit.issues.length ||
          [...audit.operations.values()].some((r) => r.issues.length),
      );
      return;
    }
    if (variant === "resume") f.after();
    if (variant === "journal") fs.appendFileSync(f.journalFile, "x");
    else if (variant === "truncate") fs.truncateSync(file, 1);
    else if (variant === "append") fs.appendFileSync(file, "x");
    else {
      const b = fs.readFileSync(file);
      fs.renameSync(file, file + "-old");
      fs.writeFileSync(file, b);
      fs.unlinkSync(file + "-old");
    }
    if (variant === "resume")
      assert.throws(
        () => nativeCollector(f.source, f.root).initial(2),
        /NATIVE_RECOVERY_DRIFT/,
      );
    else assert.throws(f.after, /NATIVE_/);
  });
