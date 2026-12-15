import { isDeepStrictEqual as equal } from "node:util";
import { requireThat as check } from "../../../io.ts";
import type { Isolation } from "./isolation.ts";
export function contained(audit: Isolation) {
  check(audit.safe && !audit.blockers.length, "FORMAL_UNRECONCILED");
}

// Do not publish individual request bodies or duplicate the wire audit in a
// failure summary. The same projection is used at stop and on sealed replay.
export function isolationReport({ calls, ...isolation }: Isolation) {
  return { isolation, calls: calls.length };
}
