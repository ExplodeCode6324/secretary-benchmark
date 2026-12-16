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
export const area = path.join(repository, ".local/benchmark/issue8-units");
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
export function safe(error: unknown) {
  const msg = error instanceof Error ? error.message : String(error);
  return {
    reason: /^[A-Z][A-Z0-9_]{2,89}$/.test(msg) ? msg : "FORMAL_HOST_ERROR",
    digest: sha(msg),
  };
}
