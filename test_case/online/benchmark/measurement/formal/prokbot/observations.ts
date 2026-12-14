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
import { resourceCoverage } from "../resource.ts";
import { flattenContent } from "../../v3/runtime/script.ts";
import { beforeStep, transition } from "./evidence.ts";

/** A matching invocation in the ledger is insufficient when the native Host clips its reply. */
export function pageVisible(
  messages: unknown,
  id: string,
  result: Record<string, unknown>,
) {
  if (
    !id ||
    !Array.isArray(messages) ||
    result.version !== "resource-pages-v1" ||
    result.outcome !== "OK" ||
    typeof result.body !== "string" ||
    !result.body.length
  )
    return false;
  const raw = JSON.stringify(result);
  return messages.some(
    (m) =>
      m.role === "tool" &&
      m.tool_call_id === id &&
      [raw, JSON.stringify(raw).slice(1, -1)].some((s) =>
        flattenContent(m.content).includes(s),
      ),
  );
}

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
  const proofs = find("prokbot.call");
  const calls = wires.flatMap((x) => x.assistantToolCalls);
  const inputs = new Set<string>();
  for (const x of wires) {
    const proof = proofs.find((ref) => read(ref).seq === x.seq);
    check(proof, "FORMAL_PROK_CALL");
    const adopted = result.archive.rows.some(
      (a) => a.valid && a.adopted === x.seq,
    );
    const step = w.steps[x.request!.sequence - 1];
    const content = sha(JSON.stringify(x.body));
    const maintenance = x.role === "summary" || x.role === "extraction";
    put("formal.call", {
      seq: x.seq,
      transition: transition(step, adopted),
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
      tools.version === "resource-pages-v1";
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
      const resources = before.host.resourceReads;
      const a = find("prokbot.tool").filter(
        (r) => r.sequence <= last && read(r).tool === "sandbox_resource_read",
      );
      const delivered = new Set<string>();
      for (const ref of a) {
        const t = read(ref),
          id = t.matched.wireToolCallId;
        if (
          !t.matched.matched ||
          !t.payload.result ||
          !calls.some((c) => c.id === id && c.name === "CallMcpTool")
        )
          continue;
        const follow = wires.find(
          (wire) =>
            wire.kind === "main_chat" &&
            wire.seq > t.matched.wireSeq &&
            wire.request!.sequence <= last &&
            pageVisible(wire.body.messages, id, t.payload.result),
        );
        if (follow) {
          delivered.add(id);
          evidence.push(follow.request!);
        }
      }
      const pages = w.steps
        .slice(0, last)
        .flatMap((s) =>
          s.action === "resource"
            ? [resourceCoverage(s.resource, resources, delivered)]
            : [],
        );
      if (x)
        evidence.push(
          put("prokbot.pages", { pages, delivered: [...delivered] }),
        );
      const ok =
        x &&
        adaptedTools &&
        pages.length > 0 &&
        pages.every((p) => p.status === "COMPLETE");
      const missingCycles =
        item.qid === "CP-R08-001-M1" && result.cuts.some((c) => !c.completed);
      evidence.push(...(x ? a : [pressure]));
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
        status: ok
          ? "PASS"
          : x && !adaptedTools
            ? "UNADAPTED"
            : missingCycles
              ? "PREREQUISITE_NOT_MET"
              : "UNRESOLVED",
        reason: x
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
              : "COLD_SOURCE_READ_UNPROVEN",
      };
      data.mechanism = mechanism;
    }
    const rolling = result.archive.complete
      ? result.archive.rows.filter(
          (r) =>
            r.valid &&
            wires.some(
              (x) => x.seq === r.adopted && x.request!.sequence <= last,
            ),
        ).length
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
    if (
      frame &&
      item.instrument === "question" &&
      frame.messages.length &&
      frame.messages.every((m) => typeof m.text === "string")
    ) {
      data.answer = frame.messages.map((m) => m.text).join("\n");
      evidence.push(
        put("prokbot.answer", {
          answer: data.answer,
          messages: frame.messages,
        }),
      );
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
