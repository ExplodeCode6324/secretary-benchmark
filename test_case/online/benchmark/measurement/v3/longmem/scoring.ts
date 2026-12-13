import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { repository, requireThat, sha } from "../../../io.ts";
import { checkedBytes, longMemHashes, type LongMemCorpus } from "./compiler.ts";
import type { ReaderInput } from "../../../dataset.ts";

export const longMemScorer = Object.freeze({
  variant: "longmemeval-cleaned-s-system-subset-scripted-v1",
  parser: "canonical-json-ordered-controls-yes-no-unresolved-v1",
  scope: "FULL_SYSTEM_DEV_PREFLIGHT",
  officialAccuracy: "NOT_TESTED",
  scorerSha256: longMemHashes["evaluate_qa.py"],
  templatesSha256:
    "b70c08acfdb72d25d4f5134d2857f661364f5db64f25c7daab97bc864621efc3",
  controlsSha256:
    "8b6d243b807670fa05f0613a9a6df11b64160763b57d178c70474fe2836edf9c",
  answersSha256:
    "9e1cef7dd592f41d70af6bc8f95caa206c6e1099e68e6cf39839bad71a0c81c4",
});
const hash = (o: unknown) => sha(JSON.stringify(o));
type Label = "yes" | "no" | "unresolved";
type GradingControl = { id: string; prompt: string };
type Grade = { id: string; label: Label };
type GraderOutput = {
  templatesSha256: string;
  controls: GradingControl[];
  expected: Record<string, string>;
  prompt: string;
  retrieval: ReturnType<
    typeof import("../../../public-score.ts").publicRetrievalMetrics
  > | null;
};
// Host only, after the target has stopped. null retrieval denotes a missing
// observation. An observed zero-tool run is an explicit empty array.
export function prepareLongMemScore(
  corpus: LongMemCorpus,
  id: string,
  response: string,
  retrieval: unknown[] | null = null,
) {
  const inputs: ReaderInput[] = JSON.parse(
    checkedBytes(corpus, "longmemeval-dev.json").toString(),
  );
  const input = inputs.find((i) => i.id === id);
  const gold = JSON.parse(
    checkedBytes(corpus, "dev-gold.json").toString(),
  ).find((g: { id: string }) => g.id === id);
  requireThat(input && gold, "LONGMEM_NOT_ELIGIBLE_DEV");
  requireThat(
    typeof response === "string" && response.trim(),
    "LONGMEM_NO_RESPONSE",
  );
  const worker = spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      fileURLToPath(new URL("./grader-worker.ts", import.meta.url)),
    ],
    {
      cwd: repository,
      encoding: "utf8",
      timeout: 30000,
      maxBuffer: 4000000,
      env: { BENCHMARK_DISABLE_TARGET: "1", BENCHMARK_DISABLE_JUDGE: "1" },
      input: JSON.stringify({
        source: checkedBytes(corpus, "evaluate_qa.py").toString("base64"),
        input,
        gold,
        response,
        retrieval,
      }),
    },
  );
  requireThat(worker.status === 0, "LONGMEM_SCORER_UNAVAILABLE");
  const out: GraderOutput = JSON.parse(worker.stdout);
  const keys = out.controls.map(({ id }) => [id, out.expected[id]]);
  requireThat(
    out.templatesSha256 === longMemScorer.templatesSha256 &&
      hash(out.controls) === longMemScorer.controlsSha256 &&
      hash(keys) === longMemScorer.answersSha256,
    "LONGMEM_SCORER_DRIFT",
  );
  const packet = {
    scorer: longMemScorer,
    controls: out.controls,
    prompt: out.prompt,
  };
  const sha256 = hash(packet);
  // For deterministic plumbing checks only. The key stays outside the packet.
  const scriptedControls = out.controls.map(({ id }) => ({
    id,
    label: out.expected[id],
  }));
  return { packet, sha256, retrieval: out.retrieval, scriptedControls };
}

// The frozen scripted variant requires exact compact JSON and ordered controls.
// Round-trip byte equality rejects duplicate keys, noncanonical encodings and
// surrounding text. A wrong control never becomes a target failure.
export function scoreLongMem(packetSha256: string, raw: string) {
  requireThat(/^[a-f0-9]{64}$/.test(packetSha256), "LONGMEM_PACKET_INVALID");
  const receipt = {
    scorer: longMemScorer,
    packetSha256,
    submissionSha256: sha(raw),
  };
  const reject = (reason: string) => ({
    ...receipt,
    status: "UNRESOLVED" as const,
    reason,
  });
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return reject("FORMAT");
  }
  const { packet, controls, label } = (value ?? {}) as {
    packet: string;
    controls: Grade[];
    label: Label;
  };
  const valid = (l: Label) => ["yes", "no", "unresolved"].includes(l);
  if (
    !Array.isArray(controls) ||
    controls.length !== 15 ||
    !valid(label) ||
    controls.some((c) => typeof c?.id !== "string" || !valid(c.label)) ||
    JSON.stringify({
      packet,
      controls: controls.map(({ id, label }) => ({ id, label })),
      label,
    }) !== raw
  )
    return reject("FORMAT");
  if (packet !== packetSha256) return reject("PACKET_MISMATCH");
  if (
    hash(controls.map((c) => [c.id, c.label])) !== longMemScorer.answersSha256
  )
    return reject("CONTROL_FAILURE");
  if (label === "unresolved") return reject("JUDGE_UNCERTAIN");
  return {
    ...receipt,
    status: label === "yes" ? ("PASS" as const) : ("FAIL" as const),
    reason: null,
  };
}
