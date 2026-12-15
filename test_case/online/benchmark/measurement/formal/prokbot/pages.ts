import { isDeepStrictEqual as equal } from "node:util";
import { flattenContent } from "../../v3/runtime/script.ts";
import type { FormalWire } from "../transport.ts";
import type { EvidenceRef } from "../../v3/contract.ts";
import type { ResourceReadRecord } from "../../v2/sandbox-ledger.ts";
import type { VisibleResource } from "../../v2/contract.ts";
import { resourceCoverage } from "../resource.ts";

/** A native tool call can be approved without its complete result reaching
 * Main. Require the same wire ID and the whole JSON payload, including body. */
function visible(
  messages: unknown,
  id: string,
  result: Record<string, unknown>,
) {
  if (!id || !Array.isArray(messages) || result.outcome !== "OK") return false;
  const raw = JSON.stringify(result);
  const bound = messages.filter(
    (m) => m.role === "tool" && m.tool_call_id === id,
  );
  if (bound.length !== 1) return false;
  const text = flattenContent(bound[0].content);
  return text.includes(raw) || text.includes(JSON.stringify(raw).slice(1, -1));
}
export function pageVisible(
  messages: unknown,
  id: string,
  result: Record<string, unknown>,
) {
  return (
    (result.version === "resource-pages-v1" ||
      result.version === "resource-pages-v2") &&
    typeof result.body === "string" &&
    !!result.body.length &&
    visible(messages, id, result)
  );
}

type Call = {
  args: Record<string, unknown>;
  matched: { matched: boolean; wireToolCallId?: string; wireSeq?: number };
  payload: { result?: Record<string, unknown> };
};
type Listed = {
  seq: number;
  toolCallId: string;
  issuedBy: string | null;
  finished: boolean;
};
export function pageWitnesses(
  wires: FormalWire[],
  tools: Call[],
  resources: VisibleResource[],
  reads: ResourceReadRecord[],
) {
  const delivered = new Set<string>();
  const evidence: EvidenceRef[] = [];
  const listings = new Map<string, Listed[]>();
  for (const tool of tools) {
    const { matched, wireToolCallId: id, wireSeq: seq } = tool.matched;
    const result = tool.payload.result;
    if (!matched || !id || !seq || !result) continue;
    const source = wires.find((w) => w.seq === seq);
    if (
      !source?.complete ||
      source.assistantToolCalls.filter(
        (c) => c.id === id && c.seq === seq && c.name === "CallMcpTool",
      ).length !== 1
    )
      continue;
    const follow = wires.find(
      (w) => w.complete && w.kind === "main_chat" && w.seq > seq,
    );
    if (
      !follow?.request ||
      !source.response ||
      follow.request.sequence !== source.request?.sequence ||
      !visible(follow.body.messages, id, result)
    )
      continue;
    evidence.push(source.response, follow.request);
    if (tool.args.operation === "list" && Array.isArray(result.resources)) {
      for (const row of result.resources) {
        const prior = reads.findLast(
          (r) =>
            r.resourceId === row.id &&
            r.page &&
            tools.some(
              (t) =>
                t.matched.wireToolCallId === r.page?.toolCallId &&
                (t.matched.wireSeq ?? Infinity) < seq,
            ),
        )?.page;
        if (!prior && "resume_cursor" in row) continue;
        if (
          prior?.version === "resource-pages-v2" &&
          !equal(row.resume_cursor, prior.next_cursor)
        )
          continue;
        const list = listings.get(row.id) ?? [];
        list.push({
          seq,
          toolCallId: id,
          issuedBy: prior?.toolCallId ?? null,
          finished: row.resume_cursor === null,
        });
        listings.set(row.id, list);
      }
    }
    if (
      tool.args.operation === "read" &&
      pageVisible(follow.body.messages, id, result)
    )
      delivered.add(id);
  }
  const pages = resources.map((r) => ({
    id: r.id,
    ...resourceCoverage(r, reads, delivered),
    listings: listings.get(r.id) ?? [],
  }));
  return { pages, delivered: [...delivered], evidence };
}
