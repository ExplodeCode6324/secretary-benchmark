/** In-memory evidence at the W audit boundary. No runner, controller,
 * private inputs or target domain. Replies deliberately repeat across turns. */
import { sha } from "../../online/benchmark/io.ts";
import { mapRoute } from "../../online/benchmark/measurement/v3/grading/routes.ts";
import { windowWorkloadV4 } from "../../online/benchmark/measurement/formal/schedule/window.ts";
import { inspectOrigins } from "../../online/benchmark/measurement/formal/prokbot/origins.ts";
import { windowExit } from "../../online/benchmark/measurement/formal/host/exit.ts";

const w = windowWorkloadV4({
  seed: sha("synthetic-exit"),
  semanticTime: "2026-01-01T00:00:00.000Z",
  deadline: "2030-01-01T00:00:00.000Z",
  maxSteps: 180,
  maxDurationMs: 180000,
});
const inputs = w.steps.flatMap((s, i) =>
  s.action === "deliver" ? [{ step: i + 1, d: s.delivery }] : [],
);
const sources = w.cuts.map((c) => c.source);
const selected = sources.map((id) => inputs.find((x) => x.d.id === id)!.d);
const bot = "test-session",
  device = "test-device";
const move = {
  beforeHost: { containerId: "box", pid: 1, startedAt: "2026-01-01T00:00:00Z" },
  afterHost: { containerId: "box", pid: 2, startedAt: "2026-01-01T00:00:03Z" },
  stoppedHost: {
    containerId: "box",
    previousPid: 1,
    pid: 0,
    status: "exited",
    previousPidAlive: false,
    finishedAt: "2026-01-01T00:00:02Z",
  },
  deviceId: device,
  agentId: bot,
  memoryDigestBefore: "stable",
  memoryDigestAfter: "stable",
};
const answer = "Repeated acknowledgement.";
type Arm = "secretary" | "prokbot";
type Scenario = {
  when?: "exit" | "late" | "restart" | "none";
  removed?: number[];
  reappear?: "restart" | "followup";
  blank?: number[];
  conflict?: boolean;
  delayed?: boolean;
  swap?: boolean;
  malformed?: boolean;
  priorLoss?: boolean;
  missingReceipt?: boolean;
  stale?: boolean;
  truncate?: boolean;
  retrieval?: boolean;
};
export function fixture(arm: Arm, options: Scenario = {}) {
  const S = arm === "secretary",
    when = options.when ?? "exit",
    removed = options.removed ?? [0];
  const native = (n: number) => "t" + n;
  const mapped = (d: (typeof selected)[number]) => mapRoute(arm, d).text;
  const message = (d: (typeof selected)[number]) => ({
    role: "user",
    content: (S ? "" : "[" + native(d.sequence) + "] ") + mapped(d),
  });
  const refs: any[] = [],
    checkpoints: any[] = [],
    frames: any[] = [],
    calls: any[] = [],
    users: any[] = [],
    observations: any[] = [];
  const main: any[] = [],
    blobs = new Map<string, Buffer>();
  const load = (ref: any) => blobs.get(ref.sha256)!;
  const v: any = {
    refs,
    checkpoints,
    load,
    json: (ref: any) => ref.data ?? JSON.parse(load(ref).toString()),
  };
  const input = (d: (typeof selected)[number]) => "input-" + d.id;
  let generation = 1,
    effective: number | null = null,
    before: number | null = null,
    summary: number | null = null;
  for (const [i, s] of w.steps.entries()) {
    const step = i + 1,
      phase = s.phase;
    function row(source: string, data: any, seq?: number) {
      const bytes = Buffer.from(
        typeof data === "string" ? data : JSON.stringify(data),
      );
      const sha256 = sha(bytes);
      blobs.set(sha256, bytes);
      const ref = {
        source,
        sequence: step,
        phase,
        call: { value: "wire-" + seq },
        content: { value: { sha256, ...(!seq ? { data } : {}) } },
      };
      refs.push(ref);
      return ref;
    }
    const frame: any = {
      sequence: step,
      phase,
      session: bot,
      messages: [],
      identity: { session_id: bot, data_domain_id: "native" },
      core: { calls: [], links: [] },
      wire: [],
      bindings: [],
      transitions: [],
    };
    checkpoints.push({
      sequence: step,
      phase,
      dispatch: "COMPLETED",
      state: { data: frame },
    });
    if (s.action === "close") {
      row("prokbot.export", { observations, partialTranscript: users });
      continue;
    }
    frames.push(frame);
    if (s.action === "open")
      row("prokbot.start", {
        bot: { agentId: bot },
        device: { deviceId: device },
        hostContainer: move.beforeHost,
      });
    if (s.action === "restart") {
      generation++;
      frame.transitions.push({ kind: "restart" });
      const h = sha(
        "[" + users.map((u) => JSON.stringify(u.id)).join(", ") + "]",
      );
      row("prokbot.restart", {
        ...move,
        transcriptEntriesBefore: users.length,
        transcriptEntriesAfter: users.length,
        transcriptIdDigestBefore: h,
        transcriptIdDigestAfter: h,
      });
      row("prokbot.restore", { proof: true, generation, session: bot, device });
    }
    if (s.action === "deliver") {
      const d = s.delivery,
        route = mapRoute(arm, d),
        requestId = "request-" + d.sequence;
      const follow = phase === "followup",
        reply = "t" + d.sequence + "s0";
      const blank = options.blank?.includes(d.sequence);
      const text = blank ? "   " : answer;
      users.push({
        id: native(d.sequence),
        role: "user",
        content: route.text,
        requestId,
      });
      frame.received = d;
      frame.bindings.push({ source: d.id, inputId: input(d), handled: true });
      row("secretary.delivery", {
        delivery: d,
        input: {
          source: d.id,
          sequence: d.sequence,
          request: requestId,
          inputId: input(d),
          ...route,
        },
      });
      row("prokbot.input", { id: d.id });
      const ack = {
        id: d.id,
        sequence: d.sequence,
        agentId: bot,
        idle: true,
        terminalFailure: null,
        inputId: "prokbot-" + bot + "-seq-" + d.sequence,
        messages: [{ id: reply, text, type: "text" }],
      };
      observations.push(ack);
      row("prokbot.delivery", { d, route, ack });
      const repeats =
        phase === "exit" || (follow && (!S || options.conflict)) ? 2 : 1;
      for (let j = 0; j < repeats; j++) {
        const evict =
          (phase === "exit" &&
            ((when === "exit" && j === 0) || (when === "late" && j === 1))) ||
          (phase === "restart" && when === "restart" && j === 0);
        if (!S && (options.delayed ? phase === "tool" : evict)) {
          summary = calls.length + 1;
          calls.push({
            seq: summary,
            step,
            phase,
            kind: "summary",
            role: "summary",
          });
        }
        if (evict) {
          before = main.at(-1).seq;
          effective = calls.length + 1;
        }
        const seq = calls.length + 1;
        const visible = selected.filter(
          (x, k) =>
            x.sequence < d.sequence &&
            !(options.priorLoss && d.sequence === 24 && k === 0) &&
            (phase === "restart" && options.swap
              ? k === 0
              : !effective ||
                !removed.includes(k) ||
                phase === options.reappear),
        );
        const messages: any[] = [...visible.map(message), message(d)];
        if (options.retrieval && follow)
          messages.push({
            role: "tool",
            tool_call_id: "read",
            content: mapped(selected[0]),
          });
        const send = !S && follow && j === 0;
        const callId = "tool-" + step;
        const tool = {
          id: callId,
          index: 0,
          type: "function",
          function: {
            name: "SendToUser",
            arguments: JSON.stringify({ type: "text", content: text }),
          },
        };
        if (!S && follow && j > 0 && !options.missingReceipt) {
          messages.push(
            { role: "assistant", tool_calls: [tool] },
            {
              role: "tool",
              tool_call_id: callId,
              content:
                '<cursor_untrusted_data_1337 source="SendToUser">\nMessage sent to user. (id: ' +
                reply +
                ")\n</cursor_untrusted_data_1337>",
            },
          );
        }
        const finish = send ? "tool_calls" : "stop";
        const delta = send
          ? { tool_calls: [tool] }
          : { content: S ? text : "" };
        const body = { messages };
        const request = row("capture.request", body, seq);
        const response = row(
          "capture.response",
          options.malformed && follow
            ? "data: {invalid}\n\ndata: [DONE]\n"
            : "data: " +
                JSON.stringify({
                  choices: [{ delta, finish_reason: finish }],
                }) +
                "\n\ndata: [DONE]\n",
          seq,
        );
        const req = request.content.value.sha256;
        const wire = {
          seq,
          body,
          request,
          response,
          complete: true,
          finish,
          role: "main",
          kind: "main_chat",
        };
        main.push(wire);
        calls.push({
          seq,
          step,
          phase,
          role: "main",
          request: req,
          response: response.content.value.sha256,
          finish,
          tools: send ? [{ id: callId, name: "SendToUser" }] : [],
        });
        if (!j)
          row("formal.route", {
            delivery: d.id,
            status: "BOUND",
            request: req,
            wireId: "wire-" + seq,
          });
        frame.wire.push(wire);
        const id = "model-" + seq;
        frame.core.links.push({ seq, callId: id });
        frame.core.calls.push({
          id,
          state: "RESPONSE_SAVED",
          role: "main",
          purpose: "MAIN",
          session_id: bot,
          stop_reason: "stop",
          request_evidence: {
            reference: { content_version: req },
            semantic: { previous_call_id: "model-" + (seq - 1) },
          },
          sources: {
            status: "available",
            input_ids: [input(d)],
            resident_input_ids: [...visible.map(input), input(d)],
            exited_input_ids: evict
              ? removed.map((k) => input(selected[k]))
              : [],
          },
        });
        if (S)
          frame.messages.push({
            id: "answer-" + seq,
            role: "assistant",
            call_id: id,
            persistence: "durable",
            text,
            truncated: follow && options.truncate,
          });
      }
      if (!S) {
        users.push({
          id: reply,
          kind: "send-message",
          requestId: options.stale && follow ? "past" : requestId,
          message: { type: "text", content: text },
        });
        frame.messages.push({ role: "assistant", id: reply, text });
      }
    }
    if (!S)
      row("prokbot.state", {
        session: bot,
        generation,
        readback: { device },
        storage: {
          memory: { digest: "stable" },
          state: {
            agent: { id: bot },
            idle: true,
            transcript: users.slice(),
            observer: {
              bootId: "boot-" + generation,
              processStartedAt: "start-" + generation,
            },
          },
        },
      });
  }
  const first = (phase: string) =>
    main.find((m) => m.request.phase === phase).seq;
  const E = first("exit"),
    R = first("restart");
  const delivered = (id: string) =>
    main.find(
      (m) => m.request.sequence === inputs.find((d) => d.d.id === id)?.step,
    );
  const opportunities = [{ status: "WITHIN" }, { status: "WITHIN" }];
  const observationsAt = (point: "exit" | "restart") =>
    sources.map((id, i) => {
      const seq = first(point);
      const exited =
        point === "restart" && options.swap
          ? i === 1
          : !!effective &&
            removed.includes(i) &&
            effective <= seq &&
            options.reappear !== point;
      return {
        id,
        point,
        first: delivered(id).seq,
        bound: true,
        resident: !exited,
      };
    });
  const views = (["exit", "restart"] as const).map((point) => ({
    point,
    seq: first(point),
    observed: true,
    rows: observationsAt(point),
  }));
  const points = views.flatMap((v) =>
    v.rows.map((x, i) => ({
      point: v.point,
      target: x.id,
      first: v.seq,
      rawExit: x.resident ? "PRESENT" : "EXITED",
      cycle: "cycle-" + i,
      eligibility: "OBSERVED_ELIGIBLE",
      natural: !x.resident,
      pairs:
        !effective || v.seq < effective || !removed.includes(i)
          ? []
          : [{ before, after: effective, linked: true, natural: true }],
    })),
  );
  const origins = (["exit", "restart"] as const).map((p) =>
    inspectOrigins(
      p,
      inputs.map(({ step, d }) => ({ step, d, text: mapped(d) })),
      main,
      users,
      {} as any,
      [],
    )!,
  );
  const archive = effective
    ? [
        {
          valid: true,
          id: "archive",
          request: summary,
          adopted: effective,
          sources: removed.map((k) => sources[k]),
          retained: sources.filter((_, k) => !removed.includes(k)),
        },
      ]
    : [];
  const cuts = w.cuts.map((cut, i) =>
    S
      ? {
          ...cut,
          complete: true,
          covered: 12,
          upperBound: 100 + i,
          sources: cut.sources.map((source) => ({
            source,
            cycle: "cycle-" + i,
          })),
          followingStep: delivered(cut.following).request.sequence,
          followingWire: delivered(cut.following).seq,
        }
      : {
          cut,
          followup: delivered(cut.following).seq,
          completed: true,
          rawExit: false,
          postRestartRawPresent: origins[1].raw.includes(cut.source),
        },
  );
  const life: any = S
    ? {
        cuts,
        points,
        originals: views,
        reads: options.retrieval
          ? [
              {
                source: sources[0],
                request: R,
                result: first("followup"),
                id: "read",
              },
            ]
          : [],
        sameDomain: true,
        pressure: "PREREQUISITE_NOT_MET",
        delivered: 29,
        upkeep: { resetConforms: true, opportunities },
      }
    : {
        cuts,
        origins,
        pressure: "UNRESOLVED",
        historyBound: true,
        opportunity: opportunities,
        recovered: [{ proof: true }],
        archive: {
          rows: archive,
          count: archive.length,
          requested: archive.length,
          complete: true,
        },
      };
  const ordinary: any = {
    coverage: "observed",
    unresolved: 0,
    distinct: ["cycle-0", "cycle-1"],
  };
  const memory: any = {
    origins,
    boundaries: w.cuts.map((c) => ({
      completed: true,
      planned: 12,
      missing: 0,
      step: c.sequence,
    })),
  };
  const proof: any = S
    ? { arm, life, frames, ordinary }
    : { arm, life, memory };
  const audit = () => windowExit(v, w, calls, proof);
  return {
    E,
    R,
    sources,
    effective,
    life,
    memory,
    ordinary,
    frames,
    v,
    calls,
    w,
    proof,
    audit,
  };
}
