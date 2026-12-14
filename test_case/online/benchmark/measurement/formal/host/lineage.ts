import { execFileSync } from "node:child_process";
import { isDeepStrictEqual as equal } from "node:util";
import { repository, requireThat as check, sha } from "../../../io.ts";
import type { WindowHeader } from "./window.ts";
/** Distinguish the original W source from the later private controller.
 * Any work-adapter change requires another qualification. */
export function compareWSource(
  old: WindowHeader["source"],
  now: WindowHeader["source"],
) {
  const { benchmark, sha256, ...common } = old;
  const { benchmark: current, sha256: _, ...next } = now;
  check(
    /^[a-f0-9]{40}$/.test(benchmark) &&
      equal(common, next) &&
      sha(
        JSON.stringify({
          v2: common.v2,
          v3: common.v3,
          dependencies: common.dependencies,
          benchmark,
          node: common.node,
        }),
      ) === sha256,
    "FORMAL_W_BUILD_DRIFT",
  );
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", repository, ...args], {
      encoding: "utf8",
      stdio: "pipe",
    });
  git("merge-base", "--is-ancestor", benchmark, current);
  const changed = git(
    "diff",
    "--name-only",
    "--no-renames",
    "-z",
    benchmark,
    current,
    "--",
    "test_case/online",
    "package.json",
    "package-lock.json",
    ".gitmodules",
    "sut",
    "sut.lock.json",
    "sut.v3.lock.json",
  )
    .split("\0")
    .filter(Boolean);
  // Only CLI argument routing, replay of the original W and the stopped
  // Core reader gained code. Match both exact blobs for each shared file.
  // New private-only modules must be absent in the W tree.
  const shared: Record<string, string[]> = {
    "test_case/online/benchmark/measurement/formal/host/core.ts": [
      "2857855c14ed6515b80ee1d3bfefd7d7e5a7cd7c",
      "61f03c2da223bfaf10a2335d337b016862c856f6",
    ],
    "test_case/online/benchmark/measurement/formal/host/window.ts": [
      "95cc7cd69e38659ef166449a2831cfe6dbbb9393",
      "7e03a390c04dfc6e7c2d8894b076f290b0b31e39",
    ],
    "test_case/online/benchmark/measurement/formal/host/index.ts": [
      "b0664b4047ab74c045e43cbef85fd62b0ec41f4e",
      "9b6735226e68eff333ee0859a5f6b7f9162a6ee3",
    ],
  };
  const added =
    /^test_case\/online\/benchmark\/measurement\/formal\/host\/(lineage|gate|campaign|judge|bundle|reader)\.ts$/;
  function blob(revision: string, file: string) {
    return git("ls-tree", revision, "--", file).match(
      /^100644 blob ([0-9a-f]{40})\t/,
    )?.[1];
  }
  check(
    changed.every((file) => {
      if (added.test(file))
        return !git("ls-tree", benchmark, "--", file) && !!blob(current, file);
      return (
        Object.hasOwn(shared, file) &&
        equal(shared[file], [blob(benchmark, file), blob(current, file)])
      );
    }),
    "FORMAL_W_DRIVER_DRIFT",
  );
  return { benchmark, current, changed };
}
