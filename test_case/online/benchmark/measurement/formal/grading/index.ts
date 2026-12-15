/** Host-only entry points. The target must be stopped. Only the transport resolves credentials. */
import { isDeepStrictEqual as same } from "node:util";
import path from "node:path";
import { inventory, read, requireThat as check, sha } from "../../../io.ts";
import {
  answerRequest,
  controlRequest,
  qualifyPrivate,
  parseDecision,
  type Attempt,
  type ControlRecord,
} from "../../v3/grading/index.ts";
import type { JudgeRequest } from "../../v2/scoring.ts";
import {
  assertJudgePair,
  formalDigest as hash,
  go,
  immutable,
  type CredentialRef,
  type FormalSpec,
  type FrozenFormal,
} from "../contract.ts";
import { executeFormal, prepareFormal, type ExecutionOptions } from "../run.ts";
import {
  checkProfile,
  checkWire,
  inspectReader,
  version,
  type JudgeProfile,
} from "./profile.ts";
import { turn, type ReaderOptions } from "./reader.ts";
import {
  checkBasis,
  materials,
  opened,
  readWork,
  type GradeSource,
  type Seal,
  type Work,
} from "./source.ts";
import { json, readCalls, type Store } from "./wire.ts";
import { analyze } from "./analysis.ts";

export {
  profileFor,
  inspectReader,
  syntheticReader,
  version,
  type JudgeProfile,
  type ReaderPaths,
} from "./profile.ts";
export type {
  Seal,
  Schedule,
  Observation,
  TrackEvidence,
  GradeSource,
} from "./source.ts";
export type { CallWitness } from "./wire.ts";
export { aggregate } from "./analysis.ts";

type Base = {
  diagnostic?: string;
  root: string;
  profile: JudgeProfile;
  basis: FrozenFormal;
};
export type Calibration = Base & { purpose: "calibration"; recheck?: Seal };
export type Grading = Base &
  GradeSource & { calibration: Seal; controlReview?: Seal } & (
    { purpose: "grade" } | { purpose: "regrade"; original: Seal }
  );
export type Task = Calibration | Grading;
type Packet = {
  key: string;
  request: Pick<JudgeRequest, "id" | "packetHash" | "query">;
  answerSha256: string;
};
type Phase = Task["purpose"];
type Materials = ReturnType<typeof materials>;
function identity(p: JudgeProfile) {
  return { model: go.served, revision: p.identity.revision };
}
export function controls(m: Materials): Packet[] {
  return m.p.pkg.controls.map((c) => ({
    key: c.control_id,
    request: controlRequest(c, m.p.pkg),
    answerSha256: sha(c.candidate_response),
  }));
}
function answers(m: Materials, w: Work): Packet[] {
  return w.keys.flatMap((k) => {
    const o = w.data.get(k.key);
    if (!o?.executed || !o.observable || o.unavailable || !o.answer?.trim())
      return [];
    const item = m.p.pkg.items.find((q) => q.qid === k.qid)!;
    return [
      {
        key: k.key,
        request: answerRequest(item, o.answer, m.p.pkg.rubric),
        answerSha256: sha(o.answer),
      },
    ];
  });
}
export function descriptor(
  task: Task,
  phase: Phase,
  packets: Packet[],
  parents: unknown,
  qualifying = false,
  unit?: string,
) {
  const { basis, profile } = task;
  const { plan, route, idleMs, backoffMs, bindings } = basis.spec;
  const run =
    unit ??
    "h5-" + (qualifying ? "controls-" : "") + phase + "-" + bindings.batch;
  const inputs = packets.map(({ key, request, answerSha256 }) => ({
    key,
    answerSha256,
    query: sha(request.query),
    packet: request.packetHash,
  }));
  const policy = hash(profile);
  const initial = hash({
    version,
    phase,
    basis: basis.freeze,
    ...(task.diagnostic ? { diagnostic: task.diagnostic } : {}),
    parents,
    policy,
  });
  const actions = inputs.map((input, i) => ({
    key: input.key,
    phase,
    sequence: i + 1,
    inputSha256: hash(input),
  }));
  // A fully sealed batch with no scorable prose still needs a report for every key.
  if (!actions.length && phase === "grade")
    actions.push({
      key: "no-answer",
      phase,
      sequence: 1,
      inputSha256: hash(inputs),
    });
  const spec: FormalSpec = {
    schema: "formal-v1",
    purpose: phase,
    track: basis.spec.track,
    route,
    idleMs,
    backoffMs,
    actions,
    bindings: {
      ...bindings,
      initial,
      domain: hash({ run, initial }),
      policy,
      prompts: hash(inputs),
    },
    plan: {
      ...plan,
      run,
      sample: "private-pair-" + phase,
      tools: [],
      permissions: [],
      materials: [],
      hashes: {
        ...plan.hashes,
        inputs: hash(inputs),
        adapter: profile.implementation,
      },
    },
  };
  return { spec, inputs, packets };
}
type Plan = ReturnType<typeof descriptor>;
function pair(
  task: Task,
  judge: FrozenFormal,
  work?: Work,
  prior?: FrozenFormal,
) {
  assertJudgePair(task.basis, judge);
  if (prior)
    check(
      same(judge.auth, prior.auth) && same(judge.spec.route, prior.spec.route),
      "FORMAL_JUDGE_AUTH_CHANGE",
    );
  if (work)
    for (const o of work.origins) {
      assertJudgePair(o.frozen, judge);
      check(same(o.frozen.spec.route, judge.spec.route), "FORMAL_SOURCE_ROUTE");
    }
}
type Ledger = { sessions: Set<string>; ids: Set<string> };
export function replay(
  plan: Plan,
  v: Store,
  profile: JudgeProfile,
  ledger: Ledger,
) {
  check(same(v.frozen.spec, plan.spec), "FORMAL_GRADE_INPUT_DRIFT");
  const calls = readCalls(v, profile.returnedVersion);
  const attempts = new Map<string, Attempt>();
  const retryable = new Set<string>();
  for (const id of v.ids) {
    check(!ledger.ids.has(id), "FORMAL_REPLY_REPLAY");
    ledger.ids.add(id);
  }
  for (const [i, { key, request }] of plan.packets.entries()) {
    const action = v.actions.get(key);
    if (!action) continue;
    const proof = v.checkpoints.find(
      (c) => c.sequence === i + 1 && c.dispatch === "RESERVED",
    );
    check(
      proof &&
        same(v.json(proof.state), { key, inputSha256: hash(plan.inputs[i]) }),
      "FORMAL_PACKET_RESERVATION",
    );
    const call = calls.find((c) => c.w.seq === i + 1);
    if (action.dispatch !== "COMPLETED") {
      const status = v.wire.get(sha(key))?.status;
      const reason = v.failure?.reason ?? "FORMAL_UNSETTLED";
      if (
        (status === "UNSENT" && reason === "FORMAL_NOT_CONNECTED") ||
        (status === "REJECTED" && reason === "FORMAL_HTTP_429")
      )
        retryable.add(key);
      attempts.set(key, { transport: reason });
      continue;
    }
    const readers = action.evidence.filter((r) => r.source === "formal.reader");
    const pre = action.evidence[0];
    check(
      pre.source === "formal.packet" &&
        pre.sourceVersion === version &&
        same(json(v, pre), plan.inputs[i]),
      "FORMAL_ANSWER_RESERVATION",
    );
    check(
      readers.length === 1 &&
        call?.w.complete &&
        call.parsed &&
        call.raw &&
        call.w.requestKey === sha(key),
      "FORMAL_TURN_MISSING",
    );
    const ref = readers[0],
      event = json<Awaited<ReturnType<typeof turn>>>(v, ref);
    checkWire(profile, request.query, call.body);
    check(
      ref.kind === "score" &&
        ref.sourceVersion === version &&
        "value" in ref.session &&
        ref.session.value === event.session &&
        !ledger.sessions.has(event.session) &&
        event.session === call.w.sessionSha256 &&
        event.userAgent === call.w.userAgentSha256 &&
        event.wire === sha(call.raw) &&
        event.raw.trim() === call.parsed.text.trim() &&
        same(event.identity, profile.identity) &&
        same(v.json(action.state), { ...plan.inputs[i], reader: hash(event) }),
      "FORMAL_READER_RECEIPT",
    );
    ledger.sessions.add(event.session);
    attempts.set(key, { ...identity(profile), raw: event.raw });
  }
  if (!plan.packets.length) check(!calls.length, "FORMAL_EMPTY_GRADE_CALL");
  return {
    attempts,
    retryable,
    metrics: calls.map((c) => c.metric),
    run: plan.spec.plan.run,
    digest: v.digest,
    firstFailure: v.failure,
    result: v.seal.result,
  };
}
export type Replies = ReturnType<typeof replay>;
export function admission(
  m: Materials,
  p: JudgeProfile,
  replies: Replies,
  review?: Replies,
) {
  const records: ControlRecord[] = [];
  for (const c of m.p.pkg.controls) {
    const reply =
      review?.attempts.get(c.control_id) ?? replies.attempts.get(c.control_id);
    if (!reply) break;
    records.push({ id: c.control_id, reply });
  }
  const details = qualifyPrivate(m.p.pkg, identity(p), records);
  const itemChecks = m.p.pkg.controls.flatMap((c, i) => {
    const record = records[i];
    const error = details.checks[i].error;
    let rows: { qid: string; status: string }[] = [];
    if (
      record &&
      "raw" in record.reply &&
      (error === null || error === "ADMISSION_LABEL")
    ) {
      rows = JSON.parse(
        record.reply.raw
          .trim()
          .replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, "$1"),
      ).results;
    }
    return c.expected_item_outcomes.map((e) => {
      const matches = rows.filter((r) => r?.qid === e.qid);
      const observed = matches.length === 1 ? matches[0].status : null;
      return {
        version,
        run: review?.attempts.has(c.control_id) ? review.run : replies.run,
        control: c.control_id,
        qid: e.qid,
        observed,
        pass:
          observed !== null && e.allowed_statuses.some((s) => s === observed),
      };
    });
  });
  return {
    ...details,
    admitted:
      details.admitted &&
      replies.result === "COMPLETE" &&
      (!review || review.result === "COMPLETE"),
    items: itemChecks.length,
    itemChecks,
    passedItems: itemChecks.filter((r) => r.pass).length,
  };
}
function controlRecheck(task: Task, m: Materials, original: Replies) {
  const checked = admission(m, task.profile, original);
  const eligible = controls(m).filter((_, i) =>
    ["FORMAT_JSON", "FORMAT_CONTROL"].includes(checked.checks[i].error ?? ""),
  );
  check(
    original.result === "COMPLETE" &&
      eligible.length &&
      checked.passed + eligible.length === checked.total,
    "FORMAL_CONTROL_REVIEW_FORBIDDEN",
  );
  return descriptor(task, "regrade", eligible, [original.digest], true);
}
function canReview(
  task: Task,
  m: Materials,
  w: Work,
  original: Replies,
  p: Packet,
) {
  const attempt = original.attempts.get(p.key);
  if (!attempt) return false;
  if ("transport" in attempt) return original.retryable.has(p.key);
  const item = m.p.pkg.items.find((q) => q.qid === p.request.id)!;
  const d = parseDecision(
    identity(task.profile),
    item,
    w.data.get(p.key)!.answer!,
    attempt,
  );
  return ["FORMAT_JSON", "FORMAT_ATOMIC", "FORMAT_C2"].includes(d.reason);
}
function compile(task: Task) {
  const m = materials(task.root),
    { basis, profile, purpose } = task;
  checkBasis(m, basis, profile);
  const ledger: Ledger = { sessions: new Set(), ids: new Set() };
  const cal = descriptor(task, "calibration", controls(m), []);
  if (purpose === "calibration") {
    const v = task.recheck ? opened(task.recheck) : undefined;
    if (v) pair(task, v.frozen);
    const first = v ? replay(cal, v, profile, ledger) : undefined;
    return {
      m,
      ledger,
      plan: first ? controlRecheck(task, m, first) : cal,
      work: undefined,
      prior: v?.frozen,
      original: first,
    };
  }
  check(basis.spec.purpose === "formal", "FORMAL_PRECHECK_NOT_GRADE");
  const cv = opened(task.calibration);
  pair(task, cv.frozen);
  const calibration = replay(cal, cv, profile, ledger);
  const controlSeal = task.controlReview
    ? opened(task.controlReview)
    : undefined;
  if (controlSeal) pair(task, controlSeal.frozen, undefined, cv.frozen);
  const review = controlSeal
    ? replay(controlRecheck(task, m, calibration), controlSeal, profile, ledger)
    : undefined;
  const admitted = admission(m, profile, calibration, review);
  check(admitted.admitted, "FORMAL_ADMISSION_REFUSED");
  const work = readWork(m, task, profile);
  check(work.origins[0].frozen.freeze === basis.freeze, "FORMAL_BASIS_CHANGED");
  pair(task, cv.frozen, work);
  for (const id of work.requests) {
    check(!ledger.ids.has(id), "FORMAL_WORK_RESPONSE_REPLAY");
    ledger.ids.add(id);
  }
  const parents = [
    calibration.digest,
    review?.digest ?? null,
    ...work.origins.map((o) => o.digest),
  ];
  const packets = answers(m, work);
  const grade = descriptor(task, "grade", packets, parents);
  const common = {
    m,
    ledger,
    work,
    calibration,
    admitted,
    review,
    prior: cv.frozen,
  };
  if (purpose === "grade")
    return { ...common, plan: grade, original: undefined };
  const v = opened(task.original);
  pair(task, v.frozen, work, cv.frozen);
  const original = replay(grade, v, profile, ledger);
  check(
    !original.firstFailure ||
      ["FORMAL_NOT_CONNECTED", "FORMAL_HTTP_429"].includes(
        original.firstFailure.reason,
      ),
    "FORMAL_QUARANTINED_GRADE",
  );
  const eligible = packets.filter((p) => canReview(task, m, work, original, p));
  check(eligible.length, "FORMAL_NO_ELIGIBLE_REVIEW");
  return {
    ...common,
    original,
    plan: descriptor(task, "regrade", eligible, [...parents, original.digest]),
  };
}
export type Options = ReaderOptions & {
  credential?: CredentialRef;
  recover?: ExecutionOptions["recover"];
};
/** current returns fresh external pins and the regenerated H4 manifest. Verify full
 * journals on entry/recovery and replay. Per dispatch, also compare every external
 * seal, the authenticated package inventory, reader runtime and code. */
function context(current: () => Task, options: Options) {
  const task = immutable(structuredClone(current()));
  const c = compile(task);
  const workload =
    task.purpose === "calibration"
      ? task.recheck
        ? [task.recheck]
        : []
      : [
          task.calibration,
          ...(task.controlReview ? [task.controlReview] : []),
          ...task.work,
          ...(task.purpose === "regrade" ? [task.original] : []),
        ];
  const profile = task.profile;
  function refresh() {
    check(same(current(), task), "FORMAL_GRADE_SCOPE_CHANGED");
    checkProfile(profile, c.plan.spec.route);
    if (c.plan.spec.route.kind === "go")
      check(
        options.paths && same(inspectReader(options.paths), profile.identity),
        "FORMAL_READER_DRIFT",
      );
    else check(!options.paths && !options.credential, "FORMAL_FIXTURE_READER");
    check(
      same(
        inventory(path.resolve(task.root)).filter((x) => x.kind === "file"),
        c.m.audit.members,
      ),
      "FORMAL_GRADE_PACKAGE_CHANGED",
    );
    for (const s of workload)
      check(
        sha(read(path.join(s.root, "seal.json"))) === s.digest,
        "FORMAL_GRADE_SEAL_CHANGED",
      );
    return c.plan.spec;
  }
  return {
    task,
    c,
    options: { current: refresh, credential: options.credential },
  };
}
export async function prepareGrading(
  current: () => Task,
  options: Options = {},
) {
  const ctx = context(current, options);
  const frozen = await prepareFormal(ctx.options);
  pair(ctx.task, frozen, ctx.c.work, ctx.c.prior);
  return frozen;
}
export async function executeGrading(
  current: () => Task,
  frozen: FrozenFormal,
  mode: "run" | "resume",
  options: Options = {},
) {
  const ctx = context(current, options),
    { task, c } = ctx;
  check(same(frozen.spec, c.plan.spec), "FORMAL_GRADE_SPEC");
  pair(task, frozen, c.work, c.prior);
  const id = frozen.spec.plan.run;
  return executeFormal(
    { ...ctx.options, id, freeze: frozen.freeze, recover: options.recover },
    mode,
    async (run) => {
      const refs = run.refs;
      for (const ref of refs.filter((r) => r.source === "capture.receipt")) {
        check("value" in ref.content, "FORMAL_MISSING_RECEIPT");
        const { responseIDs } = run.json(ref.content.value) as {
          responseIDs: string[];
        };
        for (const id of responseIDs) {
          check(!c.ledger.ids.has(id), "FORMAL_REPLY_REPLAY");
          c.ledger.ids.add(id);
        }
      }
      for (const ref of refs.filter((r) => r.source === "formal.reader")) {
        check(
          "value" in ref.session && !c.ledger.sessions.has(ref.session.value),
          "FORMAL_REUSED_SESSION",
        );
        c.ledger.sessions.add(ref.session.value);
      }
      if (!c.plan.inputs.length && !run.cursor() && !run.stopping())
        await run.step([], async () => ({
          state: { reason: "NO_ELIGIBLE_ANSWERS" },
        }));
      while (run.cursor() < c.plan.inputs.length && !run.stopping()) {
        const i = run.cursor(),
          input = c.plan.inputs[i];
        await run.step(input, async () => {
          run.record(
            {
              sequence: i + 1,
              phase: run.spec.purpose,
              source: "formal.packet",
              sourceVersion: version,
              kind: "score",
            },
            input,
          );
          const reply = await turn(
            run,
            task.profile,
            c.plan.packets[i].request.query,
            options,
            c.ledger,
          );
          check(!c.ledger.sessions.has(reply.session), "FORMAL_REUSED_SESSION");
          c.ledger.sessions.add(reply.session);
          run.record(
            {
              sequence: i + 1,
              phase: run.spec.purpose,
              source: "formal.reader",
              sourceVersion: version,
              kind: "score",
              session: { value: reply.session },
            },
            reply,
          );
          return { state: { ...input, reader: hash(reply) } };
        });
      }
      return { id, cursor: run.cursor(), planned: c.plan.spec.actions.length };
    },
  );
}
export function rebuildGrading(task: Task, seal: Seal) {
  check(
    process.env.BENCHMARK_DISABLE_JUDGE === "1" &&
      process.env.BENCHMARK_DISABLE_TARGET === "1",
    "FORMAL_OFFLINE_REQUIRED",
  );
  const c = compile(task),
    v = opened(seal);
  pair(task, v.frozen, c.work, c.prior);
  const replies = replay(c.plan, v, task.profile, c.ledger);
  const base = {
    version,
    run: replies.run,
    result: replies.result,
    profile: task.profile,
    digest: seal.digest,
    firstFailure: replies.firstFailure,
    fixture: v.frozen.spec.route.kind === "fixture",
  };
  if (!c.work)
    return {
      ...base,
      purpose: "calibration" as const,
      admission: admission(
        c.m,
        task.profile,
        c.original ?? replies,
        c.original ? replies : undefined,
      ),
      original: c.original?.digest ?? null,
      calls: [...(c.original?.metrics ?? []), ...replies.metrics],
    };
  return {
    ...base,
    purpose: task.purpose,
    admission: c.admitted,
    ...analyze(
      c.m,
      c.work,
      { identity: c.admitted.identity, controls: c.admitted.records },
      c.calibration,
      c.original ?? replies,
      c.original ? replies : null,
      task.profile,
      c.review,
    ),
  };
}
