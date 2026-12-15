import { isDeepStrictEqual as equal } from "node:util";
import { requireThat as check } from "../../../io.ts";
import type { Arm, Delivery } from "../../v3/contract.ts";
import { checkRoutes, type RouteReceipt } from "../../v3/grading/routes.ts";
import { inspectRequest } from "../../v3/runtime/script.ts";
import type { FormalRun } from "../run.ts";

/** Authenticate H3's receipt against H2's independently recorded first Main
 * request, ordered by arrival rather than completion. No reconstructed wire. */
export function routeEvidence(
  journal: Pick<FormalRun, "refs" | "json">,
  arm: Arm,
  sequence: number,
  d: Delivery,
  receipt?: RouteReceipt,
) {
  const delivery = d.id;
  if (!receipt) return { delivery, status: "NO_RECEIPT" as const };
  checkRoutes(arm, [d], [receipt]);
  for (const ref of journal.refs) {
    if (ref.sequence !== sequence || ref.source !== "capture.request") continue;
    check(
      ref.kind === "wire" &&
        ref.sourceVersion === "formal-v1" &&
        "value" in ref.content &&
        "value" in ref.call,
      "H4_CAPTURE",
    );
    const body = journal.json(ref.content.value) as Record<string, unknown>;
    const req = inspectRequest(arm, sequence, body);
    if (
      req.role !== "main" ||
      (arm === "prokbot" && (req.kind === "model_test" || !req.tools.length))
    )
      continue;
    check(equal(body, receipt.wire), "H4_FIRST_REQUEST");
    return {
      delivery,
      status: "BOUND" as const,
      wireId: ref.call.value,
      request: ref.content.value.sha256,
    };
  }
  return { delivery, status: "NO_CAPTURE" as const };
}
