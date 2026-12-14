import { sha } from "../../../io.ts";
import { mapRoute } from "../../v3/grading/routes.ts";
import { binding } from "../../v3/lifecycle/exit.ts";
import type { Request } from "../../v3/lifecycle/requests.ts";
import { flattenContent } from "../../v3/runtime/script.ts";
import { segmentHashes } from "../../v3/secretary/budget.ts";
import type { Frames } from "./lifecycle.ts";

const memoryHeader = "Working memory (source history remains queryable): ";

// Host source identity and literal exposure are independent. A repeated value
// alone cannot identify the designated occurrence. It still destroys the
// premise of a cold read if it supplies the full original.
export function classifyOriginal(x: {
  observed: boolean;
  bound: boolean;
  resident: boolean;
  sameUserMessage: boolean;
  literal: boolean;
  projected: number;
  pointer: boolean;
}) {
  const designated =
    !x.observed || !x.bound
      ? "UNRESOLVED"
      : x.resident && x.sameUserMessage
        ? "PRESENT"
        : x.resident || x.literal
          ? "UNRESOLVED"
          : "ABSENT";
  const cold = x.literal
    ? "PREREQUISITE_NOT_MET"
    : designated !== "ABSENT" || x.projected
      ? "UNRESOLVED"
      : "NO_LITERAL";
  return {
    designated,
    cold,
    pointerOnly:
      x.pointer && !x.literal && !x.projected && designated === "ABSENT",
  };
}

export function originals(frames: Frames, requests: Request[]) {
  const main = requests.filter((r) => r.wire.role === "main");
  const exit = frames.find((f) => f.phase === "exit");
  if (!exit) return [];
  const sources = frames.flatMap((f) => {
    const d = f.received;
    if (f.sequence >= exit.sequence || d?.kind !== "input") return [];
    const route = mapRoute("secretary", d),
      b = binding(frames, d.id);
    const first = main.find((r) => r.frame === f.sequence);
    const m = first?.wire.body.messages;
    const primary = Array.isArray(m)
      ? m.filter(
          (x) =>
            x.role === "user" && flattenContent(x.content).includes(route.text),
        )
      : [];
    return [
      {
        id: d.id,
        text: d.text,
        producer: route.producer,
        b,
        first: first?.wire.seq ?? null,
        exact: primary.length === 1 ? sha(JSON.stringify(primary[0])) : null,
        bound: !!(
          f.receipt &&
          b?.inputId &&
          b.eventId &&
          first?.call?.sources.input_ids.includes(b.inputId) &&
          primary.length === 1
        ),
      },
    ];
  });
  if (!sources.length) return [];
  return (["exit", "restart"] as const).map((point) => {
    const endpoint = main.find((r) => r.phase === point);
    const frame = frames.find((f) => f.sequence === endpoint?.frame);
    const seq = endpoint?.wire.seq ?? null;
    const call = endpoint?.call;
    const surface = frame?.surfaces?.find((s) => s.seq === seq && s.complete);
    const memory = frame?.core?.requestMemory?.find((m) => m.seq === seq)?.pages;
    const resident = call?.sources.resident_input_ids;
    const blocks = call?.request_evidence.semantic?.blocks;
    const segments = endpoint ? segmentHashes(endpoint.wire.body) : [];
    const observed = !!(
      frame &&
      surface &&
      memory?.length &&
      call &&
      blocks?.length &&
      resident &&
      call.sources.status === "available" &&
      blocks.length === segments.length &&
      segments.every(
        (s, i) => blocks[i].sha256 === s.sha256 && blocks[i].bytes === s.bytes,
      )
    );
    const messages = endpoint?.wire.body.messages;
    const parts = Array.isArray(messages)
      ? messages.map((m, index) => {
          const content = flattenContent(m.content),
            hash = sha(JSON.stringify(m));
          const kinds = segments.flatMap((s, i) =>
            s.message === index && blocks?.[i] ? [blocks[i].kind] : [],
          );
          const header =
            kinds.includes("working_memory") &&
            content.startsWith(memoryHeader);
          const summaries: string[] = [];
          if (header) {
            try {
              const working = JSON.parse(content.slice(memoryHeader.length));
              for (const item of working.items ?? [])
                if (typeof item.summary === "string")
                  summaries.push(item.summary);
            } catch {
              /* The v3 memory audit separately checks the complete projection. */
            }
          }
          return {
            index,
            role: m.role as string,
            hash,
            content,
            kinds,
            header,
            summaries,
          };
        })
      : [];
    const all = JSON.stringify(messages ?? []);
    const rows = sources.map(
      ({ id, text, b, bound, producer, first, exact }) => {
        const matches = parts.flatMap((p) => {
          if (
            !p.content.includes(text) &&
            !p.content.includes(JSON.stringify(text).slice(1, -1))
          )
            return [];
          return [
            {
              index: p.index,
              role: p.role,
              sameMessage: p.hash === exact,
              kind: p.kinds,
              workingMemory: p.header,
              summary: p.summaries.some((x) => x.includes(text)),
              tail: surface?.tail.includes(p.index) ?? null,
            },
          ];
        });
        const projected =
          memory
            ?.flatMap((p) => p.targets)
            .filter(
              (t) =>
                t.projected &&
                b?.eventId &&
                t.source_event_ids.includes(b.eventId),
            )
            .map((t) => ({
              id: t.id,
              kind: t.kind,
              state: t.state,
              link: t.linkage,
              truncated: t.sources_truncated,
            })) ?? [];
        const facts = {
          bound,
          resident: !!(b?.inputId && resident?.includes(b.inputId)),
          literal: matches.length > 0,
          sameUserMessage: matches.some(
            (m) => m.role === "user" && m.sameMessage && !m.workingMemory,
          ),
          pointer: [id, b?.inputId, b?.eventId].some(
            (v) => v && all.includes(v),
          ),
        };
        return {
          id,
          producer,
          first,
          ...facts,
          matches,
          projected,
          ...classifyOriginal({
            ...facts,
            observed,
            projected: projected.length,
          }),
        };
      },
    );
    return { point, seq, observed, rows };
  });
}
