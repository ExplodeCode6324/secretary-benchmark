import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual as equal } from "node:util";
import { selectPublic, type PublicQuestion } from "../../dataset.ts";
import {
  deploymentGuard,
  mkdir,
  read,
  repository,
  requireThat as check,
  sha,
  writeJSON,
} from "../../io.ts";
import { longMemHashes } from "../v3/longmem/compiler.ts";
import { longMemCutoff } from "../v3/longmem/time.ts";
import { longMemSource } from "../v3/source.ts";
import { assertDelivery, type Delivery } from "../v3/contract.ts";
import {
  formalDigest as hash,
  go,
  type CredentialRef,
  type FormalSpec,
} from "../formal/contract.ts";
import { workIdentity } from "../formal/authorization.ts";
import { secretarySettings } from "../formal/secretary/settings.ts";
import { privateJSON, owned, fields } from "../formal/host/store.ts";

export const area = path.join(repository, ".local/benchmark/longmem");
export const version = "secretary-longmem-s-cleaned-v1";
export const windowSize = 1_000_000;
const file = "longmemeval_s_cleaned.json";
type Split = "dev" | "smoke" | "full";
export function folder(batch: string) {
  check(/^[a-z0-9][a-z0-9-]{0,39}$/.test(batch), "LONGMEM_BATCH");
  const dir = path.join(area, "runs", batch);
  deploymentGuard(repository, dir);
  return dir;
}
export function questions(split: Split) {
  check(["dev", "smoke", "full"].includes(split), "LONGMEM_SPLIT");
  const bytes = read(path.join(area, file));
  check(sha(bytes) === longMemHashes[file], "LONGMEM_DATA_DRIFT");
  const all: PublicQuestion[] = JSON.parse(bytes.toString());
  check(all.length === 500, "LONGMEM_DENOMINATOR");
  const subsets = selectPublic(all);
  return split === "full" ? all : subsets[split];
}
// The source timestamp (including precision) is included in the text. No
// partitionPublicInputs here: cleaned S includes sessions after the question.
export function project(q: PublicQuestion) {
  const cutoff = longMemCutoff(q.question_date, q.haystack_dates);
  const instant = cutoff.question.earliest;
  check(
    instant &&
      q.haystack_sessions.length === cutoff.sessions.length &&
      q.haystack_sessions.length,
    "LONGMEM_DATE",
  );
  const opaque = (suffix: string) =>
    sha("lm-source-v1|" + q.question_id + "|" + suffix);
  const deliveries: Delivery[] = q.haystack_sessions.map((turns, index) => {
    const time = cutoff.sessions[index].time;
    check(time.earliest, "LONGMEM_DATE");
    const id = opaque(String(index));
    return {
      id,
      sequence: index + 1,
      kind: "input",
      route: "imported_note",
      declaredTime: time.earliest,
      text: JSON.stringify({
        source: "historical_dialogue",
        session: id,
        time,
        turns: turns.map(({ role, content }) => {
          check(
            ["user", "assistant"].includes(role) && typeof content === "string",
            "LONGMEM_TURN",
          );
          return { role, content };
        }),
      }),
    };
  });
  deliveries.push({
    id: opaque("question"),
    sequence: deliveries.length + 1,
    kind: "probe",
    route: "user_message",
    declaredTime: instant,
    text: "Current question (" + q.question_date + ", UTC):\n" + q.question,
  });
  deliveries.forEach(assertDelivery);
  return { deliveries, cutoff };
}
export function item(q: PublicQuestion, index: number) {
  const { cutoff, deliveries } = project(q);
  return {
    index,
    question_id: q.question_id,
    type: q.question_type,
    abstention: q.question_id.includes("_abs"),
    sessions: q.haystack_sessions.length,
    cutoff: cutoff.reason,
    conflicts: cutoff.sessions.filter((s) => s.reason).map((s) => s.index),
    inputs: hash(deliveries),
  };
}
export type Config = {
  batch: string;
  split: Split;
  route: FormalSpec["route"];
  credential?: CredentialRef;
  deadline: string;
};
export function prepare(config: Config) {
  const { split, route, deadline, credential, batch } = config;
  folder(batch);
  fields(
    config,
    credential
      ? ["batch", "split", "route", "deadline", "credential"]
      : ["batch", "split", "route", "deadline"],
  );
  fields(route, route.kind === "fixture" ? ["kind", "endpoint"] : ["kind"]);
  check(
    route.kind === "fixture"
      ? !credential &&
          /^http:\/\/127\.0\.0\.1:\d+\/v1\/chat\/completions$/.test(
            route.endpoint,
          )
      : route.kind === "go" && !!credential,
    "LONGMEM_ROUTE",
  );
  check(
    Date.parse(deadline) > Date.now() &&
      new Date(deadline).toISOString() === deadline,
    "LONGMEM_EXPIRED",
  );
  return {
    version,
    config,
    data: longMemHashes[file],
    model: go,
    source: longMemSource(),
    work: credential ? workIdentity(credential) : null,
    settings: secretarySettings(windowSize),
    items: questions(split).map(item),
  };
}
export type Plan = ReturnType<typeof prepare>;
export function plan(c: string) {
  const ref = path.resolve(c);
  const config = privateJSON<Config>(ref),
    p = prepare(config),
    dir = folder(config.batch);
  mkdir(path.dirname(dir));
  fs.mkdirSync(dir, { mode: 0o700 });
  writeJSON(path.join(dir, "plan.json"), { digest: hash(p), plan: p });
  return {
    batch: config.batch,
    digest: hash(p),
    split: config.split,
    route: config.route.kind,
    source: p.source,
    questions: p.items.length,
    sessions: p.items.reduce((n, x) => n + x.sessions, 0),
    strict: p.items.filter((i) => !i.cutoff).length,
    conflicts: p.items.filter((i) => i.cutoff).map((i) => i.index + 1),
  };
}
export function load(batch: string) {
  const dir = folder(batch);
  owned(dir, true);
  const { plan, digest } = privateJSON<{ plan: Plan; digest: string }>(
    path.join(dir, "plan.json"),
  );
  check(
    plan.config.batch === batch &&
      plan.version === version &&
      plan.data === longMemHashes[file] &&
      hash(plan) === digest,
    "LONGMEM_PLAN",
  );
  const all = questions(plan.config.split);
  check(equal(plan.items, all.map(item)), "LONGMEM_ITEMS");
  return { dir, plan, digest, all };
}
