import { isDeepStrictEqual as same } from "node:util";
import { requireThat as check, sha } from "../../../io.ts";
import type { EvidenceRef } from "../../v3/contract.ts";
import { formalDigest, go, isJudge } from "../contract.ts";
import type { verifyFormal } from "../journal.ts";
import type { FormalWire } from "../transport.ts";
import { parseObject, parseResponse, checkCommon, workload } from "../wire.ts";
import { version } from "./profile.ts";

export type Store = ReturnType<typeof verifyFormal>;
export function bytes(v: Store, ref: EvidenceRef) {
  check("value" in ref.content, "FORMAL_MISSING_BLOB");
  return v.load(ref.content.value);
}
export function json<T>(v: Store, ref: EvidenceRef): T {
  return JSON.parse(bytes(v, ref).toString());
}
/** Routing fingerprints and announced builds never stand in for model_version. */
export function serviceMetadata(
  raw: string,
  stream: boolean,
  expected: string,
) {
  return inspectService(raw, stream, expected, false);
}
function inspectService(
  raw: string,
  stream: boolean,
  expected: string,
  quarantined = false,
) {
  const { model, ids, usage, finish } = parseResponse(raw, stream);
  const frames = stream
    ? raw
        .split(/\r?\n/)
        .filter((l) => l.startsWith("data:") && l.slice(5).trim() !== "[DONE]")
        .map((l) => parseObject(l.slice(5)))
    : [parseObject(raw)];
  const versions = new Set<string>(),
    fingerprints = new Set<string>();
  const content: string[] = [];
  let reasoning = false;
  for (const f of frames) {
    if (f.model_version != null) {
      check(
        typeof f.model_version === "string" && f.model_version.trim(),
        "FORMAL_INVALID_VERSION",
      );
      versions.add(f.model_version);
    }
    if (typeof f.system_fingerprint === "string" && f.system_fingerprint)
      fingerprints.add(f.system_fingerprint);
    for (const c of f.choices) {
      const m = c.delta ?? c.message;
      if (typeof m?.content === "string") content.push(m.content);
      if (m?.reasoning_content) reasoning = true;
    }
  }
  const returnedVersion = [...versions][0] ?? "UNKNOWN";
  check(
    quarantined || (versions.size <= 1 && returnedVersion === expected),
    "FORMAL_SERVICE_VERSION_DRIFT",
  );
  return {
    model,
    ids,
    usage,
    finish,
    returnedVersion: versions.size > 1 ? "CONFLICT" : returnedVersion,
    fingerprints: [...fingerprints],
    reasoning,
    text: content.join(""),
  };
}
const count = (n: unknown): number | null =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : null;
function tokens(u: ReturnType<typeof serviceMetadata>["usage"]) {
  const prompt = count(u?.prompt_tokens),
    output = count(u?.completion_tokens);
  const valid =
    prompt !== null &&
    prompt > 0 &&
    output !== null &&
    (u?.total_tokens === undefined || u.total_tokens === prompt + output);
  const cached = count(u?.prompt_tokens_details?.cached_tokens),
    reasoning = count(u?.completion_tokens_details?.reasoning_tokens);
  return {
    prompt: valid ? prompt : null,
    output: valid ? output : null,
    cached: valid && cached !== null && cached <= prompt ? cached : null,
    uncached:
      valid && cached !== null && cached <= prompt ? prompt - cached : null,
    reasoning:
      valid && reasoning !== null && reasoning <= output ? reasoning : null,
  };
}
export type Transition =
  "stable_append" | "no_op" | "content_update" | "raw_exit" | "restart";
export type CallWitness = {
  seq: number;
  transition: Transition;
  repeatedMaintenance: boolean | null;
  evidence: EvidenceRef[];
};
export function readCalls(v: Store, expected: string) {
  const { plan, route } = v.frozen.spec;
  const judge = isJudge(v.frozen.spec);
  const endpoint = route.kind === "go" ? go.endpoint : route.endpoint;
  const refs = new Set(v.refs.map(formalDigest));
  const witnesses = new Map<number, CallWitness>();
  for (const r of v.refs.filter((r) => r.source === "formal.call")) {
    const w = json<CallWitness>(v, r);
    check(
      r.kind === "host" &&
        r.sourceVersion === version &&
        !witnesses.has(w.seq) &&
        w.evidence.length &&
        w.evidence.every((e) => refs.has(formalDigest(e))) &&
        [
          "stable_append",
          "no_op",
          "content_update",
          "raw_exit",
          "restart",
        ].includes(w.transition) &&
        (typeof w.repeatedMaintenance === "boolean" ||
          w.repeatedMaintenance === null),
      "FORMAL_CALL_WITNESS",
    );
    witnesses.set(w.seq, w);
  }
  const seqs = new Set<number>();
  const calls = v.refs
    .filter((r) => r.source === "capture.receipt")
    .map((ref) => {
      const w = json<FormalWire>(v, ref);
      const witness = witnesses.get(w.seq);
      check(
        !seqs.has(w.seq) &&
          w.id === "wire-" + w.seq &&
          "value" in ref.call &&
          w.id === ref.call.value &&
          w.channel === (judge ? "judge" : "target") &&
          w.endpoint === endpoint &&
          w.announced === go.announced,
        "FORMAL_CAPTURE_SCOPE",
      );
      seqs.add(w.seq);
      const raw = w.request ? bytes(v, w.request) : null;
      const body = raw ? parseObject(raw.toString()) : null;
      if (w.request)
        check(
          refs.has(formalDigest(w.request)) &&
            w.jsonSha256 === sha(JSON.stringify(body)),
          "FORMAL_CAPTURE_REQUEST",
        );
      let parsed: ReturnType<typeof serviceMetadata> | null = null;
      if (w.complete) {
        check(
          body &&
            w.response &&
            w.request &&
            refs.has(formalDigest(w.response)) &&
            w.http === 200 &&
            !w.error &&
            w.requestKey,
          "FORMAL_CAPTURE_MISSING",
        );
        checkCommon(body);
        if (!judge && plan.profile.workPolicy === "off-v1") {
          const { request, budget } = workload(v.frozen.spec, w.seq, body);
          check(
            request.kind === w.kind &&
              request.role === w.role &&
              w.maxTokens === budget.cap,
            "FORMAL_WORK_POLICY",
          );
          parseResponse(
            bytes(v, w.response).toString(),
            w.stream,
            request.kind !== "auto_review",
          );
        }
        parsed = inspectService(
          bytes(v, w.response).toString(),
          w.stream,
          expected,
          judge &&
            v.failure?.reason === "FORMAL_SERVICE_VERSION_DRIFT" &&
            v.pending === v.frozen.spec.actions[w.seq - 1]?.key,
        );
        const entry = v.wire.get(w.requestKey);
        check(
          entry?.status === "COMPLETED" &&
            same(entry.ids, parsed.ids) &&
            entry.request === sha(raw!) &&
            (body.stream === true) === w.stream &&
            same(w.usage, parsed.usage) &&
            parsed.finish === w.finish &&
            w.requestedModel === go.model &&
            w.servedModel === parsed.model &&
            same(parsed.ids, w.responseIDs),
          "FORMAL_CAPTURE_RETURN",
        );
      }
      const metric = {
        version,
        run: plan.run,
        arm: judge ? "judge" : plan.arm,
        purpose: v.frozen.spec.purpose,
        seq: w.seq,
        role: judge
          ? "judge"
          : w.kind === "auto_review"
            ? "approval"
            : (w.role ?? "unknown"),
        complete: w.complete,
        endpoint,
        announced: w.announced,
        requested: w.requestedModel ?? null,
        served: w.servedModel ?? null,
        returnedVersion: parsed?.returnedVersion ?? "UNKNOWN",
        fingerprints: parsed?.fingerprints ?? [],
        finish: w.finish ?? null,
        observedReasoning: parsed?.reasoning ?? null,
        effort: body?.reasoning_effort ?? null,
        thinking: body?.thinking ?? null,
        requestBytes: raw?.length ?? null,
        ...tokens(parsed?.usage ?? null),
        firstByteMs: w.firstByteAt
          ? count(Date.parse(w.firstByteAt) - Date.parse(w.startedAt))
          : null,
        latencyMs: w.finishedAt
          ? count(Date.parse(w.finishedAt) - Date.parse(w.startedAt))
          : null,
        transition: witness?.transition ?? "unknown",
        repeatedMaintenance: witness?.repeatedMaintenance ?? null,
      };
      return { w, metric, body, raw, parsed };
    });
  check(
    [...witnesses.keys()].every((seq) => seqs.has(seq)) &&
      calls.filter((c) => c.w.complete).length ===
        [...v.wire.values()].filter((x) => x.status === "COMPLETED").length,
    "FORMAL_CAPTURE_COUNT",
  );
  return calls;
}
export type Metric = ReturnType<typeof readCalls>[number]["metric"];
