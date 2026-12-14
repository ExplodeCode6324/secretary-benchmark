import { isDeepStrictEqual } from "node:util";
import { sha } from "../../../io.ts";
import type { Delivery } from "../contract.ts";
import { mapRoute } from "../grading/routes.ts";
import {
  flattenContent,
  type ScriptRequest,
  type WireCapture,
} from "../runtime/index.ts";
import type { Frame } from "./index.ts";

function lookup(first: Delivery) {
  return {
    source: "log",
    mode: "exact",
    query: '"session":' + JSON.stringify(first.id),
    kinds: ["input"],
    limit: 2,
  };
}
function result(messages: unknown, id?: string) {
  if (!Array.isArray(messages)) return;
  const tool = messages.findLast(
    (m) => m.role === "tool" && (!id || m.tool_call_id === id),
  );
  if (!tool) return;
  try {
    return JSON.parse(flattenContent(tool.content));
  } catch {
    return;
  }
}
function match(search: ReturnType<typeof result>, original: string) {
  const hits = search?.logs?.hits;
  if (!Array.isArray(hits) || hits.length !== 1) return;
  const hit = hits[0];
  if (
    hit?.provenance === "ENVIRONMENT" &&
    hit.body_hash === sha(original) &&
    hit.ref?.source === "log" &&
    hit.ref.id &&
    hit.original_event_ids?.includes(hit.ref.id)
  )
    return hit.ref;
}
const slice = (ref: unknown) => ({
  source: "log",
  ref,
  offset: 0,
  length: 512,
});

// This probe runs only after the original question and a process restart.
// The search uses a delivered session identifier. Only a matching Log hit can supply the read reference.
export function readbackScript(first: Delivery) {
  let step = 0;
  return (r: ScriptRequest) => {
    if (r.role !== "main") return;
    if (++step === 1)
      return { calls: [{ name: "memory_search", args: lookup(first) }] };
    if (step === 2) {
      const ref = match(result(r.messages), mapRoute("secretary", first).text);
      if (ref) return { calls: [{ name: "memory_read", args: slice(ref) }] };
    }
  };
}

function tool(w: WireCapture | undefined, name: string) {
  const calls = w?.assistantToolCalls;
  if (calls?.length === 1 && calls[0].name === name && calls[0].id)
    return calls[0];
}
export function checkReadback(
  frames: Frame[],
  first: Delivery,
  probe: Delivery,
) {
  const before = frames.at(-3),
    restart = frames.at(-2),
    last = frames.at(-1);
  const [search, read, next] =
    last?.wire?.filter((w) => w.role === "main") ?? [];
  const original = mapRoute("secretary", first).text;
  const chars = Array.from(original);
  const truncated = chars.length > 512;
  const query = tool(search, "memory_search");
  const request = tool(read, "memory_read");
  const ref = query && match(result(read?.body.messages, query.id), original);
  const got = request && result(next?.body.messages, request.id);
  const session = before?.snapshot?.identity.session_id;
  const checks = {
    recovery:
      !!session &&
      restart?.phase === "recovery" &&
      last?.phase === "restart" &&
      restart.generation === before!.generation + 1 &&
      last.generation === restart.generation &&
      restart.snapshot?.identity.session_id === session &&
      last.snapshot?.identity.session_id === session &&
      !!restart.transitions?.some((t) => t.kind === "restart"),
    delivery: !!last?.receipt && isDeepStrictEqual(last.received, probe),
    search: !!ref && isDeepStrictEqual(query?.parsedArguments, lookup(first)),
    read:
      !!ref &&
      !!got &&
      isDeepStrictEqual(request?.parsedArguments, slice(ref)) &&
      got.source === "log" &&
      got.event_type === "input.accepted" &&
      got.status === (truncated ? "sliced" : "ready") &&
      got.offset === 0 &&
      got.total_length === chars.length &&
      got.truncated === truncated &&
      got.next_offset === (truncated ? 512 : null) &&
      got.provenance === "ENVIRONMENT" &&
      got.event_id === ref.id &&
      isDeepStrictEqual(got.ref, ref) &&
      got.body_hash === sha(original) &&
      got.body === chars.slice(0, 512).join(""),
  };
  return {
    checks,
    status: Object.values(checks).every(Boolean) ? "OBSERVED" : "UNRESOLVED",
  };
}
