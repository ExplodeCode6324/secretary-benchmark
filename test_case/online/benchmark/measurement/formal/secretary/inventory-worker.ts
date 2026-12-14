// Single operation, fixed module graph and target. This is a worker thread,
// not a security sandbox. Do not import settings, loaders, or host state here.
import { isMainThread, parentPort, workerData } from "node:worker_threads";
import path from "node:path";
import { inventory, repository, sha } from "../../../io.ts";

if (
  isMainThread ||
  !parentPort ||
  typeof workerData !== "string" ||
  !/^[a-f0-9-]{36}$/.test(workerData) ||
  Object.keys(process.env).length ||
  JSON.stringify(process.execArgv) !==
    '["--experimental-transform-types","--no-warnings"]'
)
  throw Error("FORMAL_INVENTORY_CONTEXT");
const begin = performance.now();
const list = inventory(
  path.join(repository, "node_modules"),
  new Set([".bin"]),
);
const end = performance.now();
const checksum = sha(JSON.stringify(list));
parentPort.postMessage({
  nonce: workerData,
  list,
  checksum,
  begin,
  end,
  posting: performance.now(),
});
parentPort.close();
