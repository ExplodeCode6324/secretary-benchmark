/** Reader packet construction and sealed reply checks for the unit scorer. */
import { isDeepStrictEqual as same } from "node:util";
import { requireThat as check, sha } from "../../../io.ts";
import { controlRequest, type Attempt } from "../../v3/grading/index.ts";
import type { JudgeRequest } from "../../v2/scoring.ts";
import {
  formalDigest as hash,
  go,
  type FormalSpec,
  type FrozenFormal,
} from "../contract.ts";
import { checkWire, version, type JudgeProfile } from "./profile.ts";
import type { turn } from "./reader.ts";
import type { materials } from "./source.ts";
import { json, readCalls, type Store } from "./wire.ts";
type Packet = {
  key: string;
  request: Pick<JudgeRequest, "id" | "packetHash" | "query">;
  answerSha256: string;
};
type Phase = "grade" | "calibration";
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
export function descriptor(
  task: { basis: FrozenFormal; profile: JudgeProfile },
  phase: Phase,
  packets: Packet[],
  parents: unknown,
  run: string,
) {
  const { basis, profile } = task;
  const { plan, route, idleMs, backoffMs, bindings } = basis.spec;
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
    parents,
    policy,
  });
  const actions = inputs.map((input, i) => ({
    key: input.key,
    phase,
    sequence: i + 1,
    inputSha256: hash(input),
  }));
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
      const reason = v.failure?.reason ?? "FORMAL_UNSETTLED";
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
    metrics: calls.map((c) => c.metric),
    run: plan.spec.plan.run,
    digest: v.digest,
    firstFailure: v.failure,
    result: v.seal.result,
  };
}
