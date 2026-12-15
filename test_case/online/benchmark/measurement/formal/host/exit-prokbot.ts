import { isDeepStrictEqual as equal } from "node:util";
import type {
  ProkBotEventObservation,
  ProkBotStartReceipt,
  ProkBotRestartReceipt,
} from "../../../prokbot/runtime.ts";
import { extractAssistantToolCallsFromResponseText } from "../../v2/wire-forwarder.ts";
import type { Delivery } from "../../v3/contract.ts";
import { mapRoute } from "../../v3/grading/routes.ts";
import { nativeTurn, recovery } from "../../v3/native/observe.ts";
import { flattenContent } from "../../v3/runtime/script.ts";
import type { auditProkbotMemory } from "../prokbot/audit.ts";
import type { replayProkbot } from "../prokbot/observations.ts";
import type { Frame } from "../prokbot/session.ts";
import type { Main, SourceExit, Trace, Turn } from "./exit.ts";
import { parseObject } from "../wire.ts";

export type ProkbotProof = {
  arm: "prokbot";
  life: ReturnType<typeof replayProkbot>;
  memory: ReturnType<typeof auditProkbotMemory>;
};
type Entry = {
  id: string;
  role?: string;
  kind?: string;
  content?: string;
  requestId?: string;
  message?: { type: string; content: string };
};
type Sample = Parameters<typeof recovery>[2];
type State = {
  session: string;
  generation: number;
  readback: { device: string; recovery?: ProkBotRestartReceipt };
  storage: {
    memory: Sample["memory"];
    state: {
      agent: { id: string };
      transcript: Entry[];
      idle: boolean;
      observer: Sample["observer"];
    };
  };
};
type Ack = ProkBotEventObservation;
type Export = { observations: Ack[]; partialTranscript: Entry[] };
function sole<T>(rows: T[]) {
  return rows.length === 1 ? rows[0] : undefined;
}
function user(m?: Main) {
  return flattenContent(
    m?.messages.findLast((x) => x.role === "user")?.content,
  );
}
function restored(t: Trace, start?: ProkBotStartReceipt) {
  const step = t.recovery;
  const attached = t.row<{ state: State; cursor: number }>(
    "prokbot.attached",
    step,
  );
  const before = attached?.state ?? t.row<State>("prokbot.state", step - 1);
  const after = t.row<State>("prokbot.state", step);
  const reboot = t.row<ProkBotRestartReceipt>("prokbot.restart", step);
  const proof = t.row<{
    proof: boolean;
    generation: number;
    session: string;
    device: string;
  }>("prokbot.restore", step);
  const sample = ({ session, storage: { memory, state } }: State): Sample => ({
    step,
    at: "",
    bot: session,
    memory,
    observer: state.observer,
    transcript: state.transcript,
  });
  return !!(
    start &&
    reboot &&
    before &&
    after &&
    proof?.proof === true &&
    proof.session === start.bot.agentId &&
    proof.device === start.device.deviceId &&
    proof.generation === after.generation &&
    after.generation === before.generation + 1 &&
    recovery(
      {
        ...start,
        hostContainer:
          before.readback.recovery?.afterHost ?? start.hostContainer,
      },
      reboot,
      sample(before),
      sample(after),
    )
  );
}

// Match the native success result in the next Main of this turn. A tool
// proposal, an earlier identical string or a later request is insufficient.
const sent =
  /^<cursor_untrusted_data_1337 source="SendToUser">\nMessage sent to user\. \(id: (t\d+s\d+)\)\n<\/cursor_untrusted_data_1337>\n?$/;
function sends(main: Main[]) {
  return main.flatMap((m, i) => {
    if (m.finish !== "tool_calls") return [];
    const next = main[i + 1];
    if (!next) return [];
    return extractAssistantToolCallsFromResponseText(m.raw, m.seq).flatMap(
      (call) => {
        if (call.name !== "SendToUser" || !call.id) return [];
        const echoed = sole(
          next.messages.flatMap((x, index) =>
            x.role === "assistant" && Array.isArray(x.tool_calls)
              ? x.tool_calls
                  .filter((c) => c?.id === call.id)
                  .map((c) => ({ index, fn: c.function }))
              : [],
          ),
        );
        if (!echoed || echoed.fn?.name !== call.name) return [];
        let args;
        try {
          args = parseObject(call.argumentsText);
          if (!equal(args, parseObject(echoed.fn.arguments))) return [];
        } catch {
          return [];
        }
        if (
          args?.type !== "text" ||
          typeof args.content !== "string" ||
          !args.content.trim()
        )
          return [];
        const result = sole(
          next.messages.filter(
            (x) => x.role === "tool" && x.tool_call_id === call.id,
          ),
        );
        if (!result || next.messages.indexOf(result) <= echoed.index) return [];
        const id = sent.exec(flattenContent(result.content))?.[1];
        return id ? [{ id, text: args.content, seq: m.seq }] : [];
      },
    );
  });
}
function continued(
  t: Trace,
  bot: string | undefined,
  closed: Export | undefined,
  { step, delivery: d, main }: Turn,
) {
  const input = t.row<{ id: string }>("prokbot.input", step);
  const receipt = t.row<{ d: Delivery; route: unknown; ack: Ack }>(
    "prokbot.delivery",
    step,
  );
  const prev = t.row<State>("prokbot.state", step - 1)?.storage.state
    .transcript;
  const state = t.row<State>("prokbot.state", step)?.storage.state;
  const frame = t.frame<Frame>(step);
  const ack = receipt?.ack;
  const route = mapRoute("prokbot", d);
  const transcript = state?.transcript;
  const fresh = transcript?.slice(prev?.length);
  const turn = fresh && sole(fresh.filter((x) => x.role === "user"));
  const replies = fresh?.filter((x) => x.kind === "send-message");
  if (
    !ack ||
    ack.terminalFailure !== null ||
    ack.idle !== true ||
    ack.epochSealed ||
    !state?.idle ||
    !equal(ack, closed?.observations[d.sequence - 1])
  )
    t.gap("PROKBOT_FINISH");
  const output = sends(main);
  const completed = !!(
    bot &&
    frame?.sequence === step &&
    frame.phase === "followup" &&
    frame.session === bot &&
    state?.agent.id === bot &&
    input?.id === d.id &&
    receipt &&
    equal(receipt.d, d) &&
    equal(receipt.route, route) &&
    ack?.agentId === bot &&
    ack.id === d.id &&
    ack.sequence === d.sequence &&
    ack.idle &&
    !ack.terminalFailure &&
    state.idle &&
    main.at(-1)?.finish === "stop" &&
    prev &&
    transcript &&
    equal(prev, transcript.slice(0, prev.length)) &&
    fresh &&
    turn &&
    closed &&
    nativeTurn(
      closed.partialTranscript,
      d.sequence - 1,
      route.text,
      user(main[0]),
      ack,
    ) &&
    replies?.length &&
    replies.length === output.length &&
    replies.every(
      (x, i) =>
        x.requestId === turn.requestId &&
        fresh.indexOf(x) > fresh.indexOf(turn) &&
        x.id === output[i].id &&
        x.message?.content === output[i].text &&
        x.message.type === "text" &&
        ack.messages[i]?.text === output[i].text &&
        ack.messages[i]?.id === x.id,
    ) &&
    equal(
      frame.messages,
      output.map(({ id, text }) => ({ id, text, role: "assistant" })),
    )
  );
  return {
    step,
    first: main[0]?.seq ?? null,
    answer: completed ? output[0].seq : null,
    completed,
  };
}

export function prokbotExit(t: Trace, { life, memory }: ProkbotProof) {
  const { w, gap } = t;
  const start = t.row<ProkBotStartReceipt>("prokbot.start");
  const bot = start?.bot.agentId;
  const closed = t.row<Export>("prokbot.export");
  const users = closed?.partialTranscript.filter((x) => x.role === "user");
  if (
    !bot ||
    !life.historyBound ||
    life.recovered.length !== 1 ||
    !life.recovered[0]?.proof ||
    !restored(t, start) ||
    !closed ||
    users?.length !== 29 ||
    !w.steps.slice(0, -1).every((s, i) => {
      const snap = t.row<State>("prokbot.state", i + 1);
      const state = snap?.storage.state;
      return (
        snap?.session === bot &&
        snap.readback.device === start.device.deviceId &&
        state?.agent.id === bot &&
        Array.isArray(state.transcript) &&
        equal(
          state.transcript,
          closed.partialTranscript.slice(0, state.transcript.length),
        ) &&
        (i < w.steps.length - 2 ||
          state.transcript.length === closed.partialTranscript.length)
      );
    })
  )
    gap("PROKBOT_DOMAIN");
  if (
    life.cuts.length !== 2 ||
    life.opportunity.length !== 2 ||
    life.opportunity.some((o) => o.status !== "WITHIN") ||
    memory.boundaries.length !== 2
  )
    gap("PROKBOT_COVERAGE");
  const a = life.archive;
  if (
    !a.complete ||
    a.requested !== a.rows.length ||
    a.count !== a.rows.length ||
    new Set(a.rows.map((r) => r.id)).size !== a.rows.length ||
    new Set(a.rows.flatMap((r) => r.sources)).size !==
      a.rows.flatMap((r) => r.sources).length ||
    a.rows.some(
      (r) =>
        !r.valid ||
        !r.request ||
        !r.adopted ||
        r.adopted <= r.request ||
        t.calls[r.request - 1]?.kind !== "summary" ||
        t.calls[r.adopted - 1]?.role !== "main" ||
        r.sources.some((s) => r.retained.includes(s)),
    )
  )
    gap("PROKBOT_ARCHIVE");
  if (memory.origins.length !== 2 || life.origins.length !== 2)
    gap("PROKBOT_POINTS");
  const sources = w.cuts.map((cut, i): SourceExit => {
    const { source } = cut;
    const c = life.cuts[i],
      b = memory.boundaries[i];
    const next = t.turn(cut.following).main[0]?.seq ?? null;
    if (
      !c?.completed ||
      !equal(c.cut, cut) ||
      !next ||
      c.followup !== next ||
      b?.step !== cut.sequence ||
      !b.completed ||
      b.planned !== 12 ||
      b.missing !== 0
    )
      gap("PROKBOT_CUT_" + i);
    const {
        delivery: d,
        main: [initial],
      } = t.turn(source),
      first = initial?.seq ?? null;
    const native = users?.[d.sequence - 1],
      text = mapRoute("prokbot", d).text;
    function point(phase: "exit" | "restart", seq: number | null) {
      const p = sole(memory.origins.filter((p) => p.phase === phase));
      const row = p && sole(p.rows.filter((r) => r.source === source));
      const observation = sole(life.origins.filter((p) => p.phase === phase));
      if (
        seq &&
        p?.seq === seq &&
        observation?.seq === seq &&
        !observation.unbound.includes(source) &&
        observation.raw.includes(source) === p.raw.includes(source) &&
        equal(sole(observation.rows.filter((r) => r.source === source)), row) &&
        row?.bound &&
        row.first === first &&
        !p.unbound.includes(source) &&
        row.raw === p.raw.includes(source)
      )
        return row;
    }
    const exit = point("exit", t.exit),
      restart = point("restart", t.restart);
    const bound = !!(
      exit &&
      restart &&
      first &&
      native?.id &&
      native.content === text &&
      users?.filter((u) => u.id === native.id).length === 1 &&
      user(initial).includes("[" + native.id + "]") &&
      user(initial).includes(text)
    );
    if (!bound) gap("PROKBOT_SOURCE_" + i);
    // Other origins may be unbound. Both designated originals must bind,
    // but only the qualifying one must be absent at both endpoints.
    const original = (m: Main) =>
      m.messages.some(
        (x) =>
          x.role === "user" &&
          flattenContent(x.content).includes("[" + native?.id + "]") &&
          flattenContent(x.content).includes(text),
      );
    const row = sole(a.rows.filter((r) => r.sources.includes(source)));
    const adopted = row?.adopted ?? null;
    const before = t.main.findLast((m) => m.seq < (row?.request ?? 0));
    const renewed = !adopted
      ? null
      : (t.main.find((m) => m.seq >= adopted && original(m))?.seq ?? null);
    const state = (r: typeof exit) =>
      !r ? "UNRESOLVED" : r.raw ? "PRESENT" : "ABSENT";
    return {
      source,
      first,
      following: next,
      bound,
      trigger: a.rows.some(
        (r) => r.sources.includes(source) || r.retained.includes(source),
      ),
      before: before?.seq ?? null,
      effective: adopted,
      renewed,
      atExit: state(exit),
      atRestart: state(restart),
      qualifying: !!(
        bound &&
        row?.valid &&
        !row.retained.includes(source) &&
        before &&
        first &&
        before.seq >= first &&
        original(before) &&
        adopted &&
        !renewed &&
        !exit?.raw &&
        !restart?.raw &&
        c?.postRestartRawPresent === false
      ),
    };
  });
  return {
    sources,
    continued: t.followups.map((turn) => continued(t, bot, closed, turn)),
  };
}
