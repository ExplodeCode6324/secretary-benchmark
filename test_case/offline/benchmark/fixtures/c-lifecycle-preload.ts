// Load only in the comparison lifecycle tests. The controller never contacts a
// real provider: unexpected URLs are errors, with no network fallback.
import { spawn } from "node:child_process";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { directEndpoint } from "../../../online/benchmark/operator/comparison.ts";

const upstream = process.env.BENCHMARK_C_TEST_LOOPBACK;
if (
  !upstream ||
  !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/chat\/completions$/.test(upstream)
)
  throw Error("Lifecycle test requires an explicit local provider");
const forward = globalThis.fetch;
globalThis.fetch = (url, init) => {
  if (url !== directEndpoint)
    throw Error("Unexpected controller network route in lifecycle test");
  return forward(upstream, init);
};

if (process.env.BENCHMARK_C_TEST_FAIL_NATIVE_START === "1") {
  const actualSpawn = spawn;
  childProcess.spawn = ((exe: string, argv: string[], options: object) => {
    if (argv?.[0]?.endsWith("/operator/supervisor.mjs"))
      throw Error("TEST_NATIVE_LAUNCH_FAILED");
    return Reflect.apply(actualSpawn, childProcess, [exe, argv, options]);
  }) as typeof spawn;
  syncBuiltinESMExports();
}
