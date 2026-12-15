import { candidates, selected } from "./core.ts";
import {
  workPolicy,
  approvalPolicy,
  opportunityPolicy,
} from "../../v3/pair.ts";
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual as equal } from "node:util";
import {
  deploymentGuard,
  mkdir,
  noLinks,
  read,
  repository,
  requireThat as check,
  sha,
  syncDir,
  writeJSON,
} from "../../../io.ts";
import { parseObject } from "../wire.ts";
import {
  formalDigest,
  validRef,
  type CredentialRef,
  type FormalSpec,
} from "../contract.ts";
import { version, windowVersion } from "../schedule/index.ts";

export const area = path.join(repository, ".local/benchmark/formal-host-v1");
export function folder(label: string) {
  check(/^[a-z0-9][a-z0-9-]{0,37}$/.test(label), "FORMAL_HOST_LABEL");
  const dir = path.join(area, label);
  deploymentGuard(repository, dir);
  return dir;
}
export function owned(file: string, directory = false) {
  noLinks(file);
  const st = fs.lstatSync(file);
  check(
    fs.realpathSync(file) === file &&
      st.uid === process.getuid?.() &&
      (st.mode & 0o777) === (directory ? 0o700 : 0o600) &&
      (directory ? st.isDirectory() : st.isFile() && st.nlink === 1),
    "FORMAL_HOST_PRIVATE",
  );
}
export function privateJSON<T>(file: string): T {
  deploymentGuard(repository, file);
  owned(path.dirname(file), true);
  owned(file);
  return parseObject(read(file).toString()) as T;
}
export function create(label: string) {
  const dir = folder(label);
  mkdir(area);
  owned(area, true);
  fs.mkdirSync(dir, { mode: 0o700 });
  syncDir(area);
  return dir;
}
/** Within the host lease a published name is immutable, including on restart. */
export function pin(dir: string, name: string, value: unknown) {
  const file = path.join(dir, name + ".json");
  if (fs.existsSync(file))
    check(equal(privateJSON(file), value), "FORMAL_HOST_PIN_DRIFT");
  else writeJSON(file, value);
  return sha(read(file));
}
type Kind = "window" | "campaign" | "diagnostic-window" | "diagnostic-campaign";
export function singleHeader(dir: string, expected: Kind) {
  const names = fs.readdirSync(dir);
  check(
    ["window", "campaign", "diagnostic-window", "diagnostic-campaign"].every(
      (n) => names.includes(n + ".json") === (n === expected),
    ),
    "FORMAL_HOST_MIXED_HEADERS",
  );
}
export function disabled() {
  check(
    process.env.BENCHMARK_DISABLE_TARGET === "1" &&
      process.env.BENCHMARK_DISABLE_JUDGE === "1",
    "FORMAL_DOUBLE_DISABLE",
  );
}
export function fields(o: unknown, keys: string[]) {
  check(
    o &&
      typeof o === "object" &&
      !Array.isArray(o) &&
      equal(Object.keys(o).sort(), keys.sort()),
    "FORMAL_HOST_FIELDS",
  );
}
export type Config = {
  version: typeof version;
  purpose: "window";
  workload: typeof windowVersion;
  window: typeof selected.window;
  windowPolicy: typeof selected.windowPolicy;
  expansion: null;
  candidates: number[];
  workPolicy: typeof workPolicy;
  opportunityPolicy: typeof opportunityPolicy;
  approvalPolicy: typeof approvalPolicy;
  batch: string;
  route: FormalSpec["route"];
  credential?: CredentialRef;
  coreRoot: string;
  choiceDigest?: string;
  semanticTime: string;
  deadline: string;
};
export function validate(c: Config) {
  const live = c.route?.kind === "go";
  fields(c, [
    "version",
    "purpose",
    "workload",
    "window",
    "windowPolicy",
    "expansion",
    "candidates",
    "workPolicy",
    "approvalPolicy",
    "opportunityPolicy",
    "batch",
    "route",
    "coreRoot",
    "semanticTime",
    "deadline",
    ...(live ? ["credential"] : []),
    ...("choiceDigest" in c ? ["choiceDigest"] : []),
  ]);
  fields(c.route, live ? ["kind"] : ["kind", "endpoint"]);
  check(
    c.version === version &&
      c.purpose === "window" &&
      (!("choiceDigest" in c) ||
        (typeof c.choiceDigest === "string" &&
          /^[a-f0-9]{64}$/.test(c.choiceDigest))) &&
      c.workload === windowVersion &&
      c.window === selected.window &&
      c.windowPolicy === selected.windowPolicy &&
      c.expansion === null &&
      equal(c.candidates, candidates) &&
      c.workPolicy === workPolicy &&
      c.opportunityPolicy === opportunityPolicy &&
      c.approvalPolicy === approvalPolicy &&
      typeof c.batch === "string" &&
      typeof c.coreRoot === "string" &&
      path.isAbsolute(c.coreRoot) &&
      (live ||
        (c.route.kind === "fixture" &&
          /^http:\/\/127\.0\.0\.1:\d{1,5}\/v1\/chat\/completions$/.test(
            c.route.endpoint,
          ))) &&
      [c.semanticTime, c.deadline].every(
        (t) => typeof t === "string" && new Date(t).toISOString() === t,
      ) &&
      c.semanticTime < c.deadline,
    "FORMAL_HOST_CONFIG",
  );
  folder(c.batch);
  if (live) validRef(c.credential!);
  return c;
}
export function external(file: string) {
  const config = validate(privateJSON<Config>(file));
  return { file, config, digest: formalDigest(config) };
}
export function safe(error: unknown) {
  const msg = error instanceof Error ? error.message : String(error);
  return {
    reason: /^[A-Z][A-Z0-9_]{2,89}$/.test(msg) ? msg : "FORMAL_HOST_ERROR",
    digest: sha(msg),
  };
}
