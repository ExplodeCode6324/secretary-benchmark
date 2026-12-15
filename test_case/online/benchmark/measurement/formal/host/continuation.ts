import { isDeepStrictEqual as equal } from "node:util";
import { requireThat as check } from "../../../io.ts";
import { inspectIsolation, type Isolation } from "./isolation.ts";
import type { Schedule } from "../schedule/index.ts";
import { exists, readPin, recorded } from "./work.ts";
import { registered } from "./registry.ts";
import { fields } from "./store.ts";
import type { FrozenFormal } from "../contract.ts";

export function reconcile(
  dir: string,
  id: string,
  s: Schedule,
  account: FrozenFormal["auth"],
  arrivals: Set<string>,
  origin = id,
) {
  registered(dir, s, id, origin);
  const v = recorded(dir, id, s);
  check(
    equal(v.frozen.auth, account) &&
      equal(readPin(dir, "work-account"), { auth: account }),
    "FORMAL_ACCOUNT_DRIFT",
  );
  check(!!v.failure === exists(dir, id + "-failure"), "FORMAL_FIRST_FAILURE");
  if (v.failure) {
    const failure = readPin<{
      reason: string;
      digest: string;
      first: unknown;
      head: unknown;
      pending: string | null;
    }>(dir, id + "-failure");
    fields(failure, ["reason", "digest", "first", "head", "pending"]);
    check(
      failure.reason === v.failure.reason &&
        failure.digest === v.failure.digest &&
        equal(failure.first, v.failure) &&
        equal(failure.head, v.head) &&
        failure.pending === v.pending,
      "FORMAL_FIRST_FAILURE",
    );
  }
  for (const response of v.ids) {
    check(!arrivals.has(response), "FORMAL_PRIVATE_RESPONSE_REPLAY");
    arrivals.add(response);
  }
  const audit = inspectIsolation(v, s);
  if (audit.returned !== null)
    check(
      equal(readPin(dir, "work-version"), { returned: audit.returned }),
      "FORMAL_SERVICE_VERSION_DRIFT",
    );
  return { v, audit };
}
export function contained(audit: Isolation) {
  check(audit.safe && !audit.blockers.length, "FORMAL_UNRECONCILED");
}

// Do not publish individual request bodies or duplicate the wire audit in a
// failure summary. The same projection is used at stop and on sealed replay.
export function isolationReport({ calls, ...isolation }: Isolation) {
  return { isolation, calls: calls.length };
}
