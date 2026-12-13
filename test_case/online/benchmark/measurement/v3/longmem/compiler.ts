import { isDeepStrictEqual } from "node:util";
import { join } from "node:path";
import {
  partitionPublicInputs,
  selectPublic,
  type PublicQuestion,
  type ReaderInput,
} from "../../../dataset.ts";
import {
  deploymentGuard,
  read,
  repository,
  requireThat,
  sha,
} from "../../../io.ts";
import { publicSourceFiles, publicSourceURL } from "../../../public-bundle.ts";
import { assertDelivery, type Delivery } from "../contract.ts";
import { longMemCutoff } from "./time.ts";

// Byte identity of the original #121 manifest, including its provenance.
// Stored paths are inert. A restore uses the sibling files under its own root.
export const longMemManifestSha256 =
  "9c210063e0b110c9d7081ff9c717287cfad3f223776df6253fb9f4a2918a7566";
const hf = "98d7416c24c778c2fee6e6f3006e7a073259d48f";
const upstream = "9e0b455f4ef0e2ab8f2e582289761153549043fc";
export const longMemHashes = {
  "longmemeval_s_cleaned.json":
    "d6f21ea9d60a0d56f34a05b609c79c88a451d2ae03597821ea3d5a9678c3a442",
  "longmemeval_oracle.json":
    "821a2034d219ab45846873dd14c14f12cfe7776e73527a483f9dac095d38620c",
  "README.md":
    "fe31783d4e5d132681a25e4192e85def8edd214094939879f5283818c0a4a3e0",
  LICENSE: "d3c4b9aa54759df6ded337978a6f3b55b75615e5e4525c3b82d7e2627d4b9732",
  "evaluate_qa.py":
    "ecce9c4c79dc89d99534ac17b383a5cbb5b9f0c69ee98adaf0684742e3d95251",
  "print_qa_metrics.py":
    "e9283933a0cefb7a0ded7365e436ae3d1be5aac41853325e6155d83bf07607f0",
  "longmemeval-dev.json":
    "7fa9801587d371af1cdcc5e57afc0fdebccc253f68b96e64dad6f8102941cf87",
  "longmemeval-smoke.json":
    "2e9715f1f09b6adc5c635666f4cfba7b532fb712ae66952aee46278cd57c9bb2",
  "dev-gold.json":
    "e9fc464c4686e5094340961520038ff8def6694b6dff87ff393adc0e36e1df41",
  "smoke-gold.json":
    "f89aa328cf0581e2fdb6d44721d8a9fda463ba69b5a25f3407ceed8805b19919",
} as const;
Object.freeze(longMemHashes);
export type LongMemCorpus = Record<keyof typeof longMemHashes, Buffer>;
export function checkedBytes(corpus: LongMemCorpus, name: keyof LongMemCorpus) {
  const bytes = corpus[name];
  requireThat(
    Buffer.isBuffer(bytes) && sha(bytes) === longMemHashes[name],
    "LONGMEM_FILE_DRIFT",
  );
  return bytes;
}

// Use only fixed relative names. Historical manifest paths describe another
// machine or an archived facility and must never be dereferenced.
export function loadLongMem(root: string) {
  deploymentGuard(repository, root);
  const oracle = join(root, "oracles", "longmemeval");
  const corpus = {} as LongMemCorpus;
  for (const name of Object.keys(longMemHashes) as (keyof LongMemCorpus)[]) {
    corpus[name] = read(
      join(
        name === "longmemeval-dev.json" || name === "longmemeval-smoke.json"
          ? join(root, "inputs")
          : oracle,
        name,
      ),
    );
  }
  return { manifest: read(join(oracle, "manifest.json")), corpus };
}

type Cutoff = ReturnType<typeof longMemCutoff>;
function deliveries(input: ReaderInput, cutoff: Cutoff): Delivery[] {
  // Serialize only trusted projected fields, never spread a corpus turn.
  const result: Delivery[] = input.sessions.map((s, index) => ({
    id: s.id,
    sequence: index + 1,
    route: "imported_note",
    kind: "input",
    declaredTime: s.at,
    text: JSON.stringify({
      source: "historical_dialogue",
      session: s.id,
      time: cutoff.sessions[index].time,
      turns: s.turns.map((t) => ({
        source: t.id,
        role: t.role,
        content: t.content,
      })),
    }),
  }));
  result.push({
    id: input.id,
    sequence: result.length + 1,
    kind: "probe",
    route: "user_message",
    declaredTime: input.at,
    text: `Current question (${cutoff.question.raw}, UTC):\n${input.question}`,
  });
  result.forEach(assertDelivery);
  return result;
}

export function compileLongMem(manifest: Buffer, corpus: LongMemCorpus) {
  requireThat(
    Buffer.isBuffer(manifest) && sha(manifest) === longMemManifestSha256,
    "LONGMEM_MANIFEST_DRIFT",
  );
  const m = JSON.parse(manifest.toString());
  requireThat(
    m?.version === 1 &&
      m.dataset === "longmemeval_s_cleaned" &&
      m.hf_commit === hf &&
      m.repository_commit === upstream &&
      Array.isArray(m.files) &&
      m.files.length === publicSourceFiles.length,
    "LONGMEM_PIN_DRIFT",
  );
  for (const [i, name] of publicSourceFiles.entries()) {
    const entry = m.files[i];
    requireThat(
      entry?.url === publicSourceURL(name, hf, upstream) &&
        entry.sha256 === longMemHashes[name] &&
        entry.bytes === checkedBytes(corpus, name).length,
      "LONGMEM_SOURCE_DRIFT",
    );
  }
  const all: PublicQuestion[] = JSON.parse(
    corpus["longmemeval_s_cleaned.json"].toString(),
  );
  const oracle: PublicQuestion[] = JSON.parse(
    corpus["longmemeval_oracle.json"].toString(),
  );
  const refs = new Map(oracle.map((item) => [item.question_id, item]));
  requireThat(
    all.length === 500 &&
      refs.size === 500 &&
      all.every((q) => {
        const r = refs.get(q.question_id);
        return (
          r &&
          q.question === r.question &&
          q.question_type === r.question_type &&
          q.answer === r.answer
        );
      }),
    "LONGMEM_ORACLE_MISMATCH",
  );
  const selected = selectPublic(all);
  const seen = new Set<string>();
  const dev: { id: string; deliveries: Delivery[]; sha256: string }[] = [];
  const rows = (["dev", "smoke"] as const).flatMap((split) => {
    const members = selected[split];
    const inputFile = `longmemeval-${split}.json` as const,
      goldFile = `${split}-gold.json` as const;
    requireThat(
      m.inputs_sha256?.[split] === longMemHashes[inputFile] &&
        m.gold_sha256?.[split] === longMemHashes[goldFile],
      "LONGMEM_HASH_DRIFT",
    );
    const gold: { id: string; question_id: string }[] = JSON.parse(
      checkedBytes(corpus, goldFile).toString(),
    );
    const legacy = partitionPublicInputs(members);
    requireThat(
      gold.length === members.length &&
        members.every((q, i) => q.question_id === gold[i].question_id) &&
        isDeepStrictEqual(
          m[split],
          members.map((q) => q.question_id),
        ) &&
        isDeepStrictEqual(
          m.selected_inputs?.[split],
          gold.map((g) => g.id),
        ) &&
        isDeepStrictEqual(m.blocked_inputs?.[split], legacy.blocked) &&
        isDeepStrictEqual(
          JSON.parse(checkedBytes(corpus, inputFile).toString()),
          legacy.inputs,
        ),
      "LONGMEM_SELECTION_DRIFT",
    );
    return members.map((q, index) => {
      const id = gold[index].id;
      const prior = legacy.blocked.find((row) => row.id === id)?.reason ?? null;
      const input = legacy.inputs.find((item) => item.id === id);
      requireThat(!seen.has(id) && !!prior !== !!input, "LONGMEM_ID_DRIFT");
      seen.add(id);
      const cutoff = longMemCutoff(q.question_date, q.haystack_dates);
      if (split === "dev" && !cutoff.reason && input) {
        const items = deliveries(input, cutoff);
        dev.push({ id, deliveries: items, sha256: sha(JSON.stringify(items)) });
      }
      return {
        split,
        index,
        id,
        prior,
        cutoff,
        stratum: q.question_id.includes("_abs")
          ? "abstention"
          : q.question_type,
        inputSha256: input ? sha(JSON.stringify(input)) : null,
      };
    });
  });
  requireThat(
    seen.size === 56 &&
      rows.filter((r) => r.split === "dev").length === 6 &&
      rows.filter((r) => r.split === "smoke" && r.stratum === "abstention")
        .length === 8,
    "LONGMEM_DENOMINATOR",
  );
  return {
    version: "longmemeval-cleaned-s-system-preflight-v1",
    hf,
    upstream,
    manifestSha256: sha(manifest),
    files: longMemHashes,
    rows,
    blocked: rows
      .filter((r) => r.cutoff.reason)
      .map((r) => ({ split: r.split, id: r.id, reason: r.cutoff.reason })),
    dev,
  };
}
export type LongMemCompilation = ReturnType<typeof compileLongMem>;
