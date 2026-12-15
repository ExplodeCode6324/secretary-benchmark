/** Independent review of actual resource pages seen in the next native request.
 * A host read alone cannot establish delivery. Offsets count Unicode code points. */
import { requireThat as check, sha } from "../../io.ts";
import type { VisibleResource } from "../v2/contract.ts";
import { pageSize, type ResourceReadRecord } from "../v2/sandbox-ledger.ts";
export function resourceCoverage(
  resource: VisibleResource,
  rows: ResourceReadRecord[],
  delivered: Set<string>,
) {
  const chars = Array.from(resource.body);
  const total = chars.length;
  const offsets = Array.from(
    { length: Math.max(1, Math.ceil(total / pageSize)) },
    (_, i) => i * pageSize,
  );
  const seen = new Set<number>(),
    ids = new Set<string>();
  const version = rows.find((row) => row.resourceId === resource.id)?.page
    ?.version;
  for (const row of rows) {
    if (row.resourceId !== resource.id) continue;
    const p = row.page;
    check(
      row.modelInitiated &&
        p &&
        p.toolCallId &&
        !ids.has(p.toolCallId) &&
        p.version === version &&
        (version === "resource-pages-v1" || version === "resource-pages-v2") &&
        p.total === total &&
        offsets.includes(p.offset) &&
        p.length === Math.min(pageSize, total - p.offset) &&
        p.sha256 === sha(chars.slice(p.offset, p.offset + p.length).join("")) &&
        (p.offset === 0
          ? p.cursor === null
          : !!p.cursor &&
            rows.some(
              (x) =>
                x.resourceId === resource.id &&
                x.sequence < row.sequence &&
                x.page?.next_cursor === p.cursor &&
                x.page.offset + x.page.length === p.offset,
            )) &&
        (p.offset + p.length === total
          ? p.next_cursor === null
          : !!p.next_cursor && /^[a-f0-9]{64}$/.test(p.next_cursor)),
      "FORMAL_RESOURCE_PAGE",
    );
    ids.add(p.toolCallId);
    if (delivered.has(p.toolCallId)) seen.add(p.offset);
  }
  const observed = offsets.filter((n) => seen.has(n)),
    missing = offsets.filter((n) => !seen.has(n));
  const status = !observed.length
    ? ("UNOBSERVED" as const)
    : missing.length
      ? ("PARTIAL" as const)
      : ("COMPLETE" as const);
  return { status, pages: offsets.length, missing, observed, total };
}
