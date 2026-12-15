import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual as same } from "node:util";
import { read, noLinks, requireThat as check, sha } from "../../../io.ts";
import { pinnedJudgeRevision } from "../../v2/judge.ts";
import { go, formalDigest, immutable, type FormalSpec } from "../contract.ts";
import { checkCommon, checkJudge, parseObject } from "../wire.ts";

import { pairPolicy } from "../../v3/pair.ts";
export const version = pairPolicy;
export const reader = fileURLToPath(
  new URL("../../v2/reader.py", import.meta.url),
);
export type ReaderPaths = { hermes: string; python: string };
export type Runtime = {
  python: string;
  openai: string;
  httpx: string;
  pydantic: string;
};
export type ReaderIdentity = {
  revision: string;
  interpreterSha256: string;
  pluginSha256: string;
  runtime: Runtime;
};
type Defaults = {
  model: string;
  stream: true;
  thinking: { type: "enabled" };
  stream_options?: { include_usage: true };
  reasoning_effort?: string;
  temperature?: number;
  top_p?: number;
  max_tokens?: number;
  max_completion_tokens?: number;
};
const sanitizedEnv = {
  PATH: "/usr/bin:/bin:/opt/homebrew/bin",
  LANG: "en_US.UTF-8",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_OPTIONAL_LOCKS: "0",
};
/** Pin code and interpreter only. Never launch a CLI or consult the operator's Hermes home. */
export function inspectReader(paths: ReaderPaths): ReaderIdentity {
  const { hermes, python } = paths;
  noLinks(hermes);
  check(path.isAbsolute(python), "FORMAL_PYTHON_PATH");
  const inspect = (cmd: string, args: string[]) =>
    execFileSync(cmd, args, {
      env: sanitizedEnv,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      cwd: hermes,
    }).trim();
  const git = (...args: string[]) => inspect("git", args);
  const revision = git("rev-parse", "HEAD");
  check(
    git("rev-parse", "--show-toplevel") === hermes &&
      revision === pinnedJudgeRevision &&
      !git("status", "--porcelain", "--untracked-files=normal"),
    "FORMAL_READER_REVISION",
  );
  const runtime: Runtime = JSON.parse(
    inspect(python, [
      "-I",
      "-B",
      "-c",
      'import sys,json,importlib.metadata as m; print(json.dumps(dict(python=sys.version.split()[0], **{n:m.version(n) for n in ("openai","httpx","pydantic")})))',
    ]),
  );
  return {
    revision,
    runtime,
    interpreterSha256: sha(fs.readFileSync(fs.realpathSync(python))),
    pluginSha256: sha(
      read(
        path.join(hermes, "plugins/model-providers/opencode-zen/__init__.py"),
      ),
    ),
  };
}
export const syntheticReader: ReaderIdentity = immutable({
  revision: "fixture-only",
  runtime: {
    python: "fixture",
    openai: "fixture",
    httpx: "fixture",
    pydantic: "fixture",
  },
  interpreterSha256: sha("fixture"),
  pluginSha256: sha("fixture"),
});
export function profileFor(
  identity: ReaderIdentity,
  defaults: Defaults,
  returnedVersion: string,
) {
  check(
    (identity.revision === pinnedJudgeRevision ||
      same(identity, syntheticReader)) &&
      [identity.interpreterSha256, identity.pluginSha256].every((s) =>
        /^[a-f0-9]{64}$/.test(s),
      ) &&
      ["python", "openai", "httpx", "pydantic"].every((k) =>
        identity.runtime[k as keyof Runtime]?.trim(),
      ) &&
      typeof returnedVersion === "string" &&
      returnedVersion.trim() === returnedVersion &&
      !!returnedVersion,
    "FORMAL_JUDGE_PROFILE",
  );
  check(
    Object.keys(defaults).every((k) =>
      [
        "model",
        "stream",
        "stream_options",
        "thinking",
        "reasoning_effort",
        "max_tokens",
        "max_completion_tokens",
        "temperature",
        "top_p",
      ].includes(k),
    ) &&
      !(defaults.max_tokens && defaults.max_completion_tokens) &&
      [defaults.max_tokens, defaults.max_completion_tokens].every(
        (n) => n === undefined || (Number.isSafeInteger(n) && n > 0),
      ) &&
      [defaults.temperature, defaults.top_p].every(
        (n) => n === undefined || Number.isFinite(n),
      ) &&
      (!("stream_options" in defaults) ||
        same(defaults.stream_options, { include_usage: true })) &&
      (!("reasoning_effort" in defaults) ||
        ["ultra", "xhigh", "high", "max"].includes(
          defaults.reasoning_effort!,
        )) &&
      defaults.model === go.model &&
      defaults.stream === true &&
      same(defaults.thinking, { type: "enabled" }),
    "FORMAL_JUDGE_MAPPING",
  );
  const implementation = formalDigest(
    [
      "profile.ts",
      "reader.ts",
      "source.ts",
      "wire.ts",
      "analysis.ts",
      "index.ts",
      "../../v2/reader.py",
      "../wire.ts",
      "../transport.ts",
    ].map((n) => sha(read(fileURLToPath(new URL(n, import.meta.url))))),
  );
  return immutable(
    structuredClone({
      version,
      implementation,
      identity,
      defaults,
      returnedVersion,
      requestedEffort: "ultra",
      plugin: "opencode-zen",
      service: go,
      review: "one-explicit-format-or-proven-transport-v1",
    }),
  );
}
export type JudgeProfile = ReturnType<typeof profileFor>;
export function checkProfile(p: JudgeProfile, route: FormalSpec["route"]) {
  check(
    same(p, profileFor(p.identity, p.defaults, p.returnedVersion)) &&
      (route.kind === "fixture") === same(p.identity, syntheticReader),
    "FORMAL_READER_PROFILE",
  );
}
export function checkWire(
  profile: JudgeProfile,
  query: string,
  value: unknown,
) {
  const body =
    typeof value === "string"
      ? parseObject(value)
      : (value as Record<string, unknown>);
  checkCommon(body);
  checkJudge(body, query);
  check(
    same(body, {
      ...profile.defaults,
      messages: [{ role: "user", content: query }],
    }),
    "FORMAL_READER_WIRE_DRIFT",
  );
}
