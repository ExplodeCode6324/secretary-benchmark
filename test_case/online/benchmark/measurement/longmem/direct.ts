import path from "node:path";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual as equal } from "node:util";
import { requireThat as check, mkdir } from "../../io.ts";
import {
  formalDigest as hash,
  go,
  type FormalSpec,
} from "../formal/contract.ts";
import { pin, privateJSON } from "../formal/host/store.ts";
import type { FormalRun } from "../formal/run.ts";
import {
  forwardWork,
  wireRecord,
  type FormalWire,
} from "../formal/transport.ts";
import { load as blob } from "../formal/journal.ts";
import { longMemSource } from "../v3/source.ts";
import type { Delivery } from "../v3/contract.ts";
import type { load } from "./plan.ts";
type Batch = ReturnType<typeof load>;
const policy = "longmem-direct-joined-json-v1";
type Freeze = {
  policy: string;
  digest: string;
  source: Batch["plan"]["source"];
};

// The original plan and Secretary receipts stay immutable. A direct-only
// extension can use a newer benchmark revision with the same contract.
export function directLane(b: Batch, start = false): Batch {
  const dir = path.join(b.dir, "direct");
  if (start) {
    mkdir(dir);
    pin(dir, "freeze", { policy, digest: b.digest, source: longMemSource() });
  }
  const f = privateJSON<Freeze>(path.join(dir, "freeze.json"));
  check(
    f.policy === policy &&
      f.digest === b.digest &&
      equal(f.source.core, b.plan.source.core),
    "LONGMEM_DIRECT_DRIFT",
  );
  return { ...b, dir, plan: { ...b.plan, source: f.source } };
}

export function directBody(deliveries: Delivery[]) {
  return {
    model: go.model,
    messages: [
      { role: "user", content: deliveries.map((d) => d.text).join("\n\n") },
    ],
    stream: true,
    stream_options: { include_usage: true },
    max_tokens: 8192,
    thinking: { type: "disabled" },
  };
}

type Body = ReturnType<typeof directBody>;
export function directSpec(base: FormalSpec, body: Body): FormalSpec {
  // Reuse the validated Secretary main generation profile for the transport.
  // No Secretary worker, tools, native prompts, PG or memory actions run.
  return {
    ...base,
    track: "longmem-direct",
    plan: { ...base.plan, tools: [], permissions: ["stateless"] },
    actions: [
      { phase: "direct", sequence: 1, key: "direct", inputSha256: hash(body) },
    ],
    bindings: {
      ...base.bindings,
      initial: hash("empty"),
      prompts: hash(body.messages),
      schedule: hash(body),
      policy: hash(policy),
      evidence: hash("capture.receipt"),
    },
  };
}
export async function readDirect(run: FormalRun, body: Body) {
  await run.step(body, async () => {
    const { record } = await forwardWork({
      run,
      raw: Buffer.from(JSON.stringify(body)),
      record: wireRecord(run, 1),
      position: () => ({ phase: "direct", sequence: 1 }),
      session: randomUUID(),
      userAgent: "secretary-benchmark/longmem-direct",
      capability: randomUUID(),
      assertWire(value) {
        check(
          equal(typeof value === "string" ? JSON.parse(value) : value, body),
          "FORMAL_DIRECT_BODY",
        );
      },
    });
    return {
      state: { finish: record.finish, tools: record.assistantToolCalls.length },
    };
  });
}
export function directAnswer(root: string, body: Body, wires: FormalWire[]) {
  const w = wires[0];
  check(
    wires.length === 1 &&
      w?.complete &&
      w.channel === "target" &&
      w.servedModel === go.served &&
      w.role === "main" &&
      w.request &&
      "value" in w.request.content &&
      equal(JSON.parse(blob(root, w.request.content.value).toString()), body) &&
      w.response &&
      "value" in w.response.content,
    "LONGMEM_DIRECT_EVIDENCE",
  );
  if (w.finish !== "stop" || w.assistantToolCalls.length) return null;
  const raw = blob(root, w.response.content.value).toString();
  return directText(raw);
}
export function directText(raw: string) {
  const parts = raw
    .split(/\r?\n/)
    .filter((l) => l.startsWith("data:") && l.slice(5).trim() !== "[DONE]")
    .map((l) => JSON.parse(l.slice(5)).choices[0]?.delta?.content ?? "");
  if (!parts.every((p) => typeof p === "string")) return null;
  const text = parts.join("");
  return text.trim() ? text : null;
}
