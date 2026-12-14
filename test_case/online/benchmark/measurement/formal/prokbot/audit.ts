/** Read-only H3N maintenance replay. Never requires a guest, upstream access,
 * a private answer key, or the original worktree's owner capability. */
import { isDeepStrictEqual as equal } from "node:util";
import { requireThat as check } from "../../../io.ts";
import { assertNativeMemoryObservation } from "../../../prokbot/maintenance-receipt.ts";
import { prokBotMemoryObserverSourceDigests } from "../../../prokbot/runtime.ts";
import { verifyFormal } from "../journal.ts";
import type { EvidenceRef, Delivery } from "../../v3/contract.ts";
import { inspectRequest } from "../../v3/runtime/script.ts";
import { category } from "../../v3/runtime/reserve.ts";
import { verifiedFinish } from "../../v3/native/observe.ts";
import { retained, type Proposal } from "../../v3/native/synthesis.ts";
import type { FormalWire } from "../transport.ts";
import { originFrames } from "./origins.ts";
import { coverage, sources } from "./evidence.ts";

type Sample = Parameters<typeof verifiedFinish>[0]["before"];
type Finish = Parameters<typeof verifiedFinish>[0];
type Attempt = NonNullable<ReturnType<typeof sources>>;

function object(bytes: Buffer, stream: boolean) {
  try {
    const raw = bytes.toString("utf8");
    const parts = stream
      ? raw
          .split(/\r?\n/)
          .filter(
            (l) => l.startsWith("data:") && l.slice(5).trim() !== "[DONE]",
          )
          .map((l) => JSON.parse(l.slice(5)))
      : [JSON.parse(raw)];
    return JSON.parse(
      parts
        .flatMap((f) => f.choices)
        .map((c) => (c.delta ?? c.message)?.content ?? "")
        .join(""),
    );
  } catch {
    return null;
  }
}

/** Reconstruct evidence lists and native invocation IDs independently.
 * Certify persistence only for single-profile creates where the file,
 * marker, API and original proposal all agree. Other operations retain their
 * native dispositions without assuming publish or cold use. */
export function auditProkbotMemory(root: string, digest: string) {
  check(
    process.env.BENCHMARK_DISABLE_TARGET === "1" &&
      process.env.BENCHMARK_DISABLE_JUDGE === "1" &&
      /^[0-9a-f]{64}$/.test(digest),
    "FORMAL_PROK_REPLAY_SCOPE",
  );
  const v = verifyFormal(root, digest);
  check(
    v.seal.result === "COMPLETE" && v.frozen.spec.plan.arm === "prokbot",
    "FORMAL_PROK_REPLAY_SCOPE",
  );
  const bytes = (ref: EvidenceRef) => {
    check(ref && "value" in ref.content, "FORMAL_PROK_MISSING_BLOB");
    return v.load(ref.content.value);
  };
  const read = (ref: EvidenceRef) => JSON.parse(bytes(ref).toString());
  const refs = (source: string) => v.refs.filter((r) => r.source === source);
  const receipts = refs("capture.receipt")
    .map((r) => read(r) as FormalWire)
    .sort((a, b) => a.seq - b.seq);
  const wires = receipts.map((w, i) => {
    check(
      w.seq === i + 1 && w.complete && w.request && w.response,
      "FORMAL_PROK_INCOMPLETE",
    );
    return { ...w, body: read(w.request) };
  });
  const pins = prokBotMemoryObserverSourceDigests(false, true);
  const boots = v.refs
    .filter((r) =>
      ["prokbot.start", "prokbot.restart", "prokbot.resume"].includes(r.source),
    )
    .map((r) => read(r).memoryObserver);
  const events: Finish[] = [];
  let before: Sample | undefined;
  const samples = refs("prokbot.state").map((ref) => {
    const {
      session: bot,
      storage: {
        state: { transcript, observer },
        memory,
      },
    } = read(ref);
    assertNativeMemoryObservation(observer);
    const b = boots.find((x) => x?.bootId === observer.bootId);
    check(
      b &&
        b.pid === observer.pid &&
        observer.pidAlive &&
        !observer.writeErrors &&
        !observer.readError &&
        b.processStartedAt === observer.processStartedAt &&
        observer.readiness.attached &&
        observer.readiness.currentService === "observed" &&
        observer.readiness.serviceGeneration > 0 &&
        !observer.readiness.attachError &&
        equal(observer.digests, b.digests) &&
        observer.digests.loadedObserverSha256 === pins.observerSha256 &&
        observer.digests.loadedWrapperSha256 === pins.overlaySha256 &&
        observer.digests.library.sha256 === pins.librarySha256,
      "FORMAL_PROK_OBSERVER",
    );
    const after: Sample = {
      bot,
      transcript,
      memory,
      observer,
      step: ref.sequence,
      at: ref.at,
    };
    const prev =
      before?.observer.bootId === observer.bootId
        ? before.observer.records
        : [];
    check(
      equal(observer.records.slice(0, prev.length), prev) &&
        observer.records.every((r, i) => r.ordinal === i + 1),
      "FORMAL_PROK_REPORT_PREFIX",
    );
    if (before)
      for (const report of observer.records.slice(prev.length))
        events.push({ before, after, report });
    before = after;
    return after;
  });
  check(
    samples.length > 0 && !samples[0].observer.records.length,
    "FORMAL_PROK_INITIAL_RECORDS",
  );
  const proposals: Proposal[] = [];
  const attempts: Attempt[] = [];
  let pending: Proposal | undefined;
  const deliveries = refs("prokbot.delivery").map((r) => ({
    step: r.sequence,
    d: read(r).d as Delivery,
  }));
  for (const wire of wires) {
    if (wire.kind !== "memory_extraction") continue;
    const req = inspectRequest("prokbot", wire.seq, wire.body);
    const input = JSON.parse(req.lastUser);
    const result = object(bytes(wire.response!), wire.stream);
    if (category(req) === "extraction") {
      const attempt = sources(
        req,
        deliveries
          .filter((d) => d.step <= wire.request!.sequence)
          .map((d) => d.d),
      );
      check(attempt, "FORMAL_PROK_UNBOUND_EXTRACTION");
      attempts.push(attempt);
      pending = {
        seq: req.seq,
        input,
        changes: Array.isArray(result?.changes) ? result.changes : [],
        sources: attempt.items.flatMap((i) => (i.delivery ? [i.delivery] : [])),
      };
      proposals.push(pending);
    } else if (category(req) === "verification" && pending) {
      pending.verification = req.seq;
      const { today, currentMemories, newEvidence: evidence } = pending.input;
      pending.approved =
        result?.approved === true &&
        equal(input, {
          today,
          currentMemories,
          evidence,
          proposedChanges: pending.changes,
        });
      pending = undefined;
    }
  }
  const reports = events.map((e) => e.report);
  const rows = proposals.map((p, i) => {
    const ids = p.input.newEvidence.map((x) => x.id);
    const matches = events.filter((e) => equal(e.report.evidenceIds, ids));
    const f = matches.length === 1 ? matches[0] : null;
    const c = p.changes[0];
    const verified = !!(
      f &&
      c?.action === "create" &&
      c.kind === "profile" &&
      typeof c.content === "string" &&
      c.content &&
      c.sourceEvidenceIds?.length &&
      c.sourceEvidenceIds.every((s) => ids.includes(s)) &&
      verifiedFinish(f, p, proposals, wires, reports, c.content)
    );
    const published = verified ? f!.after.step : null;
    const reloads = samples.filter(
      (s, j) =>
        published !== null &&
        s.step > published &&
        j &&
        s.observer.bootId !== samples[j - 1].observer.bootId,
    );
    const end = f ? Date.parse(f.report.reportedAt) : NaN;
    const age = end - Math.min(...p.input.newEvidence.map((x) => x.occurredAt));
    return {
      request: p.seq,
      verification: p.verification ?? null,
      approved: p.approved ?? null,
      inputs: ids.length,
      matched: p.sources.length,
      clipped: attempts[i].items.filter((x) => x.clipped).length,
      report: f?.report.outcome ?? null,
      elapsedMs: f?.report.durationMs ?? null,
      oldestSourceAgeMs: Number.isFinite(age) && age >= 0 ? age : null,
      published,
      retainedAfterReload: reloads.length
        ? reloads.every((s) => retained(s.memory, c.content))
        : null,
      retainedAtClose: verified
        ? retained(samples.at(-1)!.memory, c.content)
        : null,
    };
  });
  let previous = 0;
  const boundaries = refs("prokbot.coverage").map((ref) => {
    const original = read(ref);
    const scope = deliveries
      .filter((d) => d.step > previous && d.step <= ref.sequence)
      .map((d) => d.d.id);
    const requests = attempts.filter((a) => {
      const step = wires[a.seq - 1].request!.sequence;
      return step > previous && step <= ref.sequence;
    });
    const snapshot = refs("prokbot.state").find(
      (r) => r.sequence === ref.sequence,
    );
    check(snapshot && equal(scope, original.planned), "FORMAL_PROK_BOUNDARY");
    const actual = coverage(scope, requests, read(snapshot));
    check(
      equal({ ...actual, cut: original.cut }, original),
      "FORMAL_PROK_REPLAY_DRIFT",
    );
    previous = ref.sequence;
    return {
      step: ref.sequence,
      planned: scope.length,
      attempts: requests.length,
      missing: actual.missing.length,
      clipped: actual.clipped.length,
      completed: actual.completed,
      pendingLoss: actual.pendingLoss,
      publishedByCutoff: rows.filter(
        (r) =>
          requests.some((q) => q.seq === r.request) &&
          r.published !== null &&
          r.published <= ref.sequence,
      ).length,
    };
  });
  return {
    digest,
    boots: boots.length,
    origins: originFrames(v, wires),
    snapshots: samples.length,
    rows,
    boundaries,
    outcomes: reports.map((r) => r.outcome),
    unbound: reports.filter((r) => r.binding !== "invocation").length,
  };
}
