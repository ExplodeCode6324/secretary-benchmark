import { requireThat, sha } from "../../../io.ts";
import { answerRequest, scriptedGrader, qualifyPrivate } from "./judge.ts";
import { evaluate } from "./evaluation.ts";
import type { ScoringPackage } from "../../v2/scoring.ts";

/** Synthetic failed-answer control, never a measurement of a target. */
export function privatePreflight(pkg: ScoringPackage) {
  const grader = scriptedGrader(pkg);
  const admission = qualifyPrivate(pkg, grader.identity, grader.controls);
  requireThat(admission.admitted, "V3_SCRIPTED_CONTROLS_FAILED");
  const item = pkg.items.find(
    (i) =>
      i.capabilities.includes("M1-06") &&
      i.instrument === "question" &&
      i.reference.required.length,
  );
  requireThat(item, "V3_MISSING_BLIND_SEARCH_CASE");
  const answer = "Preflight: no answer supplied.";
  const req = answerRequest(item, answer, pkg.rubric);
  const packet = JSON.parse(
    req.query.slice(req.query.lastIndexOf("\nPACKET=") + 8),
  );
  const facts = packet.items[0].reference_facts.map(
    ({ id }: { id: string }) => ({
      id,
      verdict: "ABSENT",
      quote: "",
      reason: "synthetic absence",
    }),
  );
  const raw = JSON.stringify({
    packet_sha256: req.packetHash,
    results: [{ question_id: "q1", abstained: false, facts, assertions: [] }],
    c2_status: "FAIL",
    reason: "synthetic absence",
  });
  const decision = evaluate(grader, {
    qid: item.qid,
    executed: true,
    answer,
    attempts: [{ ...grader.identity, raw }],
  });
  requireThat(
    decision.status === "FAIL" &&
      decision.attempts[0].atomic?.verdict === "FAIL",
    "V3_SCRIPTED_NEGATIVE_CONTROL",
  );
  return {
    scope: "SCRIPTED_PARSER_ONLY",
    identity: grader.identity,
    passed: admission.passed,
    total: admission.total,
    controlDigest: sha(JSON.stringify(admission)),
    definition: decision.definition,
    negative: decision.status,
    packetHash: req.packetHash,
  };
}
