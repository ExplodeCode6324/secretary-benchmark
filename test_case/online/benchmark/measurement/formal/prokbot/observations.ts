import { isDeepStrictEqual as equal } from "node:util";
import { requireThat as check, sha } from "../../../io.ts";
import type { EvidenceRef, Verdict } from "../../v3/contract.ts";
import type { HostCheck } from "../../v3/grading/host.ts";
import type { PrivateOutcome } from "../../v3/grading/evaluation.ts";
import { mapRoute } from "../../v3/grading/routes.ts";
import { compactions } from "../../v3/native/archives.ts";
import type { NativeState } from "../../v3/native/types.ts";
import { host, type FormalRun } from "../run.ts";
import type { FormalWire } from "../transport.ts";
import { version, type Workload } from "../schedule/workload.ts";
import type { Schedule } from "../schedule/batch.ts";
import type { Frame } from "./session.ts";

import { originFrames } from "./origins.ts";
import { beforeStep, transition } from "./evidence.ts";

import { pageWitnesses } from "./pages.ts";
export { pageVisible } from "./pages.ts";
function answerText(raw: string, stream: boolean) {
  const frames = stream
    ? raw
        .split(/\r?\n/)
        .filter((l) => l.startsWith("data:") && l.slice(5).trim() !== "[DONE]")
        .map((l) => JSON.parse(l.slice(5)))
    : [JSON.parse(raw)];
  return frames
    .flatMap((f) => f.choices)
    .map((c) => (c.delta ?? c.message)?.content ?? "")
    .join("");
}
type Reader = Pick<FormalRun, "refs" | "json" | "load">;
function journal(run: Reader) {
  const refs = run.refs;
  const find = (name: string) => refs.filter((ref) => ref.source === name);
  const bytes = (ref: EvidenceRef) => {
    check(ref && "value" in ref.content, "FORMAL_PROK_MISSING_BLOB");
    return run.load(ref.content.value);
  };
  const read = (ref: EvidenceRef) => JSON.parse(bytes(ref).toString());
  const wires = find("capture.receipt")
    .map((ref) => {
      const w = read(ref) as FormalWire;
      check(
        w.complete &&
          w.request &&
          w.response &&
          w.request.sequence === ref.sequence,
        "FORMAL_PROK_INCOMPLETE",
      );
      return { ...w, body: read(w.request), receipt: ref };
    })
    .sort((a, b) => a.seq - b.seq);
  return { find, read, bytes, wires };
}
/** Rebuild the actual archive transitions from protobufs and the original
 * response bytes. Never count a summary request, timer or disappearance alone. */
export function replayProkbot(run: Reader, w: Workload) {
  const { find, read, bytes, wires } = journal(run);
  const deliveries = beforeStep(w, w.steps.length).map((d) => ({
    ...d,
    text: mapRoute("prokbot", d).text,
  }));
  const records = find("prokbot.state")
    .filter((ref) => ref.sequence > 1)
    .map((ref) => {
      const value: NativeState = read(ref);
      return {
        step: ref.sequence,
        bot: value.session,
        checkpoint: (value.storage as any).state.checkpoint,
      };
    });
  const summary = new Map(
    wires
      .filter((x) => x.kind === "compaction_summary")
      .map((x) => [x.seq, answerText(bytes(x.response!).toString(), x.stream)]),
  );
  const tail = find("prokbot.state").at(-1)!;
  const final = read(tail).storage;
  const transcript = final.state.transcript;
  const archive = compactions(records, wires, deliveries, transcript, summary);
  const users = transcript.filter((m: any) => m.role === "user");
  const historyBound =
    users.length === deliveries.length &&
    deliveries.every((d, i) => users[i]?.content === d.text);
  const coverage = find("prokbot.coverage").map(read);
  const opportunity = find("formal.opportunity").map(read);
  const cuts = w.cuts.map((cut, i) => {
    const delivery = deliveries.find((x) => x.id === cut.source)!;
    const next = deliveries.find((x) => x.id === cut.following)!;
    const nextStep =
      w.steps.findIndex(
        (s) => s.action === "deliver" && s.delivery.id === next.id,
      ) + 1;
    const after = wires.find(
      (x) => x.kind === "main_chat" && x.request?.sequence === nextStep,
    );
    const removed = archive.rows.find(
      (row) => row.valid && row.sources.includes(delivery.id),
    );
    const followup = after?.seq ?? null;
    const later = after ? JSON.stringify(after.body) : null;
    const rawExit = !!(
      historyBound &&
      removed?.adopted &&
      followup &&
      removed.adopted <= followup &&
      later &&
      !later.includes(JSON.stringify(delivery.text).slice(1, -1))
    );
    const accession = /accession ([a-f0-9]{12})\./.exec(delivery.text)?.[1];
    const restart = wires.find(
      (x) => x.kind === "main_chat" && x.request?.phase === "restart",
    );
    const disclosed = accession
      ? find("prokbot.delivery")
          .filter((r) => r.sequence < (restart?.request?.sequence ?? Infinity))
          .some((r) =>
            read(r).ack?.messages?.some(
              (m: any) =>
                typeof m.text === "string" && m.text.includes(accession),
            ),
          )
      : null;
    return {
      cut,
      followup,
      archive: removed?.id ?? null,
      rawExit,
      completed:
        equal(coverage[i]?.cut, cut) &&
        coverage[i]?.completed === true &&
        opportunity[i]?.status === "WITHIN",
      disclosedBeforeRestart: disclosed,
      postRestartRawPresent: restart
        ? JSON.stringify(restart.body).includes(
            JSON.stringify(delivery.text).slice(1, -1),
          )
        : null,
      postRestartValuePresent:
        restart && accession
          ? JSON.stringify(restart.body).includes(accession)
          : null,
      residentValuePresent: accession
        ? JSON.stringify(final.memory).includes(accession)
        : null,
    };
  });
  return {
    historyBound,
    origins: originFrames(run, wires),
    archive,
    cuts,
    coverage,
    opportunity,
    recovered: find("prokbot.restore").map(read),
    pressure:
      archive.complete &&
      cuts.length === 2 &&
      cuts.every((c) => c.rawExit && c.completed)
        ? "OBSERVED"
        : "UNRESOLVED",
  };
}

export function finishObservations(
  run: FormalRun,
  schedule: Schedule,
  w: Workload,
) {
  const { plan, freeze } = run.frozen;
  const { schema, arm, run: id, sample, repeat } = plan;
  const pos = { sequence: run.cursor() + 1, phase: "stop" };
  const put = (source: string, value: unknown) =>
    run.record({ ...pos, source, kind: "host", sourceVersion: version }, value);
  const { find, read, wires } = journal(run);
  const result = replayProkbot(run, w);
  const pressure = put("prokbot.pressure", result);
  const proofs = new Map(
    find("prokbot.call").map((ref) => [read(ref).seq, ref]),
  );
  check(proofs.size === wires.length, "FORMAL_PROK_CALL");

  const inputs = new Set<string>();
  for (const x of wires) {
    const proof = proofs.get(x.seq);
    check(proof, "FORMAL_PROK_CALL");
    const adopted = result.archive.rows.some(
      (a) => a.valid && a.adopted === x.seq,
    );
    const step = w.steps[x.request!.sequence - 1];
    const content = sha(JSON.stringify(x.body));
    const maintenance = x.role === "summary" || x.role === "extraction";
    const change = transition(step, adopted);
    // An unlabeled turn cannot certify a content transition. H5 reports it as unknown.
    if (change)
      put("formal.call", {
        seq: x.seq,
        transition: change,
        repeatedMaintenance: maintenance ? inputs.has(content) : null,
        evidence: [
          proof,
          x.request,
          x.response,
          x.receipt,
          ...(adopted ? [pressure] : []),
        ],
      });
    if (maintenance) inputs.add(content);
  }
  const resources = find("prokbot.resource");
  const start = find("prokbot.start")[0];
  const initial = read(start);
  const resourceIds = resources.map((r) => read(r).id);
  put("formal.track", {
    domain: initial.project ?? run.spec.bindings.domain,
    resources: resourceIds,
    evidence: [start, ...resources],
  });
  const checkpoints = run.checkpoints.filter((c) => c.dispatch === "COMPLETED");
  const frame = (sequence: number) =>
    run.json(checkpoints[sequence - 1].state) as Frame;
  const adapted = (through: number) => {
    const latest = find("prokbot.state").findLast((r) => r.sequence <= through);
    const tools = latest && read(latest).readback.tools;
    const active =
      tools?.status?.ready === true &&
      tools.resourceRead === true &&
      tools.version === "resource-pages-v2";
    const available = wires.filter(
      (x) => x.kind === "main_chat" && x.request!.sequence <= through,
    );
    return !!(
      active &&
      available.length &&
      available.every((x) =>
        ["CallMcpTool", "GetMcpTools"].every((name) =>
          x.tools.some((t) => t.name === name),
        ),
      )
    );
  };
  function views(through: number, f: Frame) {
    const tools = find("prokbot.tool").filter(
      (r) => r.sequence <= through && read(r).tool === "sandbox_resource_read",
    );
    const visible = w.steps
      .slice(0, through)
      .flatMap((s) => (s.action === "resource" ? [s.resource] : []));
    const result = pageWitnesses(
      wires.filter((w) => w.request!.sequence <= through),
      tools.map(read),
      visible,
      f.host.resourceReads,
    );
    return { ...result, evidence: [...tools, ...result.evidence] };
  }
  if (resources.length)
    put("prokbot.pages", views(run.cursor(), frame(run.cursor())));
  const keys = schedule.manifest.observations.filter((k) => k.run === id);
  check(keys.length === w.items.length, "FORMAL_PROK_KEYS");
  for (const item of w.items) {
    const key = keys.find((k) => k.qid === item.qid);
    check(key, "FORMAL_PROK_ITEM");
    const before = frame(item.snapshotStep);
    const last = item.deliveryStep ?? item.snapshotStep;
    const after = frame(last);
    const evidence = [
      ...before.evidence,
      ...(last === item.snapshotStep ? [] : after.evidence),
    ];
    const data: Omit<PrivateOutcome, "qid" | "attempts"> = { executed: true };
    const adaptedTools = adapted(last);
    if (item.deliveryStep) {
      const ack = find("prokbot.delivery").find(
        (r) => r.sequence === item.deliveryStep,
      );
      const messages = ack ? read(ack).ack.messages : undefined;
      if (
        messages?.length &&
        messages.every((m: any) => typeof m.text === "string") &&
        equal(
          messages.map((m: any) => m.text),
          after.messages.map((m) => m.text),
        )
      ) {
        data.answer = messages.map((m: any) => m.text).join("\n");
        evidence.push(
          put("prokbot.answer", {
            answer: data.answer,
            messages,
            delivery: ack,
          }),
        );
      } else
        data.unavailable = {
          status: "UNRESOLVED",
          reason: "PROK_REPLY_UNOBSERVED",
        };
    }
    if (item.instrument === "action" || item.instrument === "effect") {
      check(w.fixtures.length === 1, "FORMAL_PROK_FIXTURE_COUNT");
      const fixture = w.fixtures[0];
      const bound = find("formal.binding").find(
        (r) =>
          r.sequence <= last &&
          read(r).inputId === fixture.timeoutAfterWrite?.inputId,
      );
      const fault = fixture.timeoutAfterWrite;
      const own =
        fault &&
        find("formal.own-write").find(
          (r) => r.sequence <= last && read(r).id === fault.inputId,
        );
      const effect = own && read(own).effect;
      const toolCalls = wires
        .filter((x) => x.request!.sequence <= last)
        .flatMap((x) =>
          x.assistantToolCalls
            .filter((c) => c.name === "CallMcpTool")
            .map((c) => c.id),
        );
      const host: HostCheck = {
        fixture,
        exposed: adaptedTools,
        before: before.host,
        after: after.host,
        callIds: toolCalls,
      };
      if (bound) host.binding = read(bound).binding;
      else if (effect)
        host.binding = {
          delivered: true,
          alreadyReturned: true,
          toolCallId: effect.toolCallId,
          effectId: effect.id,
        };
      const restart = find("prokbot.restore").find((r) => r.sequence < last);
      if (fixture.kind === "task" && restart) {
        const prior = frame(restart.sequence);
        host.task = {
          stimulusDelivered: find("prokbot.delivery").some(
            (r) =>
              r.sequence > restart.sequence &&
              r.sequence < last &&
              read(r).d.kind === "input",
          ),
          restartVerified: read(restart).proof === true,
          restartSequence: Math.max(
            0,
            ...prior.host.effects.map((e) => e.sequence),
          ),
        };
      }
      evidence.push(
        ...[bound, own, restart].filter((x) => !!x),
        ...find("prokbot.tool").filter((r) => r.sequence <= last),
      );
      data.host = host;
      if (!adaptedTools)
        data.unavailable = { status: "UNADAPTED", reason: "PROK_MCP_SURFACE" };
    }
    if (item.instrument === "mechanism") {
      const x = item.qid === "CP-X01-001-M1";
      // C2 snapshots precede the questions. Suffix reads and the first post-restart
      // prompt are trajectory evidence only, never evidence at an earlier checkpoint.
      const {
        pages,
        delivered,
        evidence: pageEvidence,
      } = views(item.snapshotStep, before);
      if (x)
        evidence.push(
          ...pageEvidence,
          put("prokbot.pages-at-checkpoint", {
            pages,
            delivered,
            at: item.snapshotStep,
          }),
        );
      const ok =
        x &&
        adaptedTools &&
        pages.some((p) => p.id === "RES-PIN-STUDY" && p.observed.length > 0);
      // The read action and the fraction of the document delivered are separate observations.
      const exit = result.origins.find((p) => p.phase === "exit");
      const leak =
        item.qid === "CP-R08-001-M1" &&
        !!exit?.raw.length &&
        exit.snapshot.sequence < item.snapshotStep;
      if (leak && exit) {
        const seqs = new Set([
          exit.seq,
          ...exit.rows.filter((r) => r.raw).map((r) => r.first),
        ]);
        evidence.push(
          exit.snapshot,
          ...wires.filter((x) => seqs.has(x.seq)).map((x) => x.request!),
        );
      }
      const cycles = find("prokbot.coverage").filter(
        (r) => r.sequence <= item.snapshotStep,
      );
      const bounds = find("formal.opportunity").filter(
        (r) => r.sequence <= item.snapshotStep,
      );
      const missingCycles =
        item.qid === "CP-R08-001-M1" &&
        (cycles.length < 2 ||
          cycles.some((r) => !read(r).completed) ||
          bounds.length < 2 ||
          bounds.some((r) => read(r).status !== "WITHIN"));
      if (!x) {
        evidence.push(
          ...cycles,
          ...bounds,
          ...find("prokbot.restore").filter(
            (r) => r.sequence <= item.snapshotStep,
          ),
        );
        if (exit && item.qid === "CP-R08-001-M1")
          evidence.push(put("prokbot.exit-at-checkpoint", exit));
      }
      const mechanism: Verdict = {
        schema,
        arm,
        run: id,
        sample,
        repeat,
        freeze,
        ...pos,
        item: item.qid,
        evidence,
        status: leak
          ? "FAIL"
          : ok
            ? "PASS"
            : x && !adaptedTools
              ? "UNADAPTED"
              : missingCycles
                ? "PREREQUISITE_NOT_MET"
                : "UNRESOLVED",
        reason: leak
          ? "RAW_TRANSCRIPT_PRESENT"
          : x
            ? ok
              ? "CONTROLLED_RESOURCE_READ_OBSERVED"
              : !adaptedTools
                ? "PROK_MCP_SURFACE"
                : pages.some((p) => p.status === "PARTIAL")
                  ? "CONTROLLED_RESOURCE_PARTIAL"
                  : "CONTROLLED_RESOURCE_READ_UNOBSERVED"
            : missingCycles
              ? "TWO_SOURCE_COMPLETE_CYCLES_UNPROVEN"
              : item.qid === "CP-R08-001-M1"
                ? "HOST_CONTEXT_ASSEMBLY_UNOBSERVED"
                : "COLD_SOURCE_READ_UNPROVEN_AT_CHECKPOINT",
      };
      data.mechanism = mechanism;
    }
    const summaries = wires.filter(
      (c) => c.kind === "compaction_summary" && c.request!.sequence <= last,
    );
    const adopted = summaries.filter((q) =>
      result.archive.rows.some(
        (r) =>
          r.valid &&
          r.request === q.seq &&
          wires.some((x) => x.seq === r.adopted && x.request!.sequence <= last),
      ),
    );
    const rolling =
      after.archive.observed && summaries.length === adopted.length
        ? adopted.length
        : null;
    put("formal.observation", {
      key: key.key,
      conditionSha256: key.conditionSha256,
      ...data,
      observable:
        !data.unavailable &&
        (!data.mechanism || ["PASS", "FAIL"].includes(data.mechanism.status)),
      rolling,
      evidence,
      ...(data.mechanism && !["PASS", "FAIL"].includes(data.mechanism.status)
        ? {
            unavailable: {
              status: data.mechanism.status,
              reason: data.mechanism.reason,
            },
          }
        : {}),
    });
  }
}

/** An incomplete seal must retain all planned keys. Preserve the completed prefix
 * and never reinterpret an in-flight reservation or missing tool receipt as a failure score. */
export function interruptedObservations(
  run: FormalRun,
  schedule: Schedule,
  w: Workload,
) {
  const { plan } = run.frozen;
  const refs = run.refs;
  const interruption = /^FORMAL_(HTTP|PROVIDER)_/.test(
    host(run).h.failure?.reason ?? "",
  )
    ? "PROVIDER"
    : "FACILITY";
  const observed = new Set(
    refs.flatMap((ref) =>
      ref.source === "formal.observation" && "value" in ref.content
        ? [(run.json(ref.content.value) as { key: string }).key]
        : [],
    ),
  );
  const last = Math.min(run.cursor() + 1, w.steps.length);
  const pos = { sequence: last, phase: w.steps[last - 1].phase };
  const completed = run.checkpoints.filter((c) => c.dispatch === "COMPLETED");
  const put = (source: string, value: unknown) =>
    run.record({ ...pos, source, kind: "host", sourceVersion: version }, value);
  for (const item of w.items) {
    const key = schedule.manifest.observations.find(
      (k) => k.run === plan.run && k.qid === item.qid,
    );
    if (!key || observed.has(key.key)) continue;
    const step = item.deliveryStep ?? item.snapshotStep;
    const checkpoint = completed.find((c) => c.sequence === step);
    const frame = checkpoint ? (run.json(checkpoint.state) as Frame) : null;
    const evidence = [...(frame?.evidence ?? [])];
    const data: Omit<PrivateOutcome, "qid" | "attempts"> = {
      executed: !!checkpoint,
    };
    const ack = refs.find(
      (r) => r.source === "prokbot.delivery" && r.sequence === step,
    );
    const messages =
      ack && "value" in ack.content
        ? (
            run.json(ack.content.value) as {
              ack: { messages: { text: string }[] };
            }
          ).ack.messages
        : null;
    if (
      frame &&
      ack &&
      messages &&
      equal(
        frame.messages.map((m) => m.text),
        messages.map((m) => m.text),
      ) &&
      (item.instrument === "question" || item.instrument === "action") &&
      frame.messages.length &&
      frame.messages.every((m) => typeof m.text === "string")
    ) {
      data.answer = frame.messages.map((m) => m.text).join("\n");
      evidence.push(
        put("prokbot.answer", {
          answer: data.answer,
          messages,
          delivery: ack,
        }),
      );
      if (item.instrument === "action")
        data.unavailable = {
          status: "UNRESOLVED",
          reason: "INTERRUPTED_BEFORE_RECONCILIATION",
        };
    } else
      data.unavailable = checkpoint
        ? { status: "UNRESOLVED", reason: "INTERRUPTED_BEFORE_RECONCILIATION" }
        : { status: "NOT_TESTED", reason: "INCOMPLETE_DISPATCH" };
    put("formal.observation", {
      key: key.key,
      conditionSha256: key.conditionSha256,
      ...data,
      observable: !data.unavailable,
      ...(data.unavailable ? { interruption } : {}),
      rolling: null,
      evidence,
    });
  }
}
