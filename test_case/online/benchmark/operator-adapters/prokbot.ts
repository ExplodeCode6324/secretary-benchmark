import type { TargetStart } from "../operator/comparison.ts";
import { canaries, need, serveNative } from "./protocol.ts";

let endpoint: string | undefined, token: string | undefined;
let stopped = false;

async function call(command: string, data = {}) {
  need(endpoint && token, "PROKBOT_COMPANION_NOT_BOUND");
  const response = await fetch(endpoint + "/" + command, {
    method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: JSON.stringify(data), redirect: "error", signal: AbortSignal.timeout(895_000),
  });
  const body = await response.json();
  need(response.ok, body.error ?? "PROKBOT_COMPANION_FAILED");
  return body;
}

serveNative("prokbot", async (command, data) => {
  if (command === "start") {
    const start = data as TargetStart;
    need(start.target === "native" && !start.resume && start.dsn === null && start.ingress && start.nativeRun?.ingressToken &&
      /^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(start.ingress), "PROKBOT_COMPARISON_START_CONTRACT");
    const denied = canaries(start.control, start.denied);
    endpoint = start.ingress;
    token = start.nativeRun.ingressToken;
    const ready = await call("start");
    return { ready: true, denied, identity: ready.identity,
      isolation: { positive: true, denied: true, evidence: { bridgeDenied: denied, guest: ready.evidence } } };
  }
  const result = await call(command, data);
  if (command === "stop") stopped = result.stopped === true;
  return result;
}, async () => { if (endpoint && !stopped) await call("stop"); });
