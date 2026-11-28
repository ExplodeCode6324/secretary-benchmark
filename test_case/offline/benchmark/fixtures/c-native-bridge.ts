// Synthetic protocol exerciser. The live operator rejects this entry path.
import fs from "node:fs";
import readline from "node:readline";
import { randomUUID } from "node:crypto";
import type {
  Observation,
  TargetEvent,
  TargetIdentity,
  TargetStart,
  WorkCapability,
} from "../../../online/benchmark/operator/comparison.ts";

const observations: Observation[] = [];
const store = randomUUID();
let identity: TargetIdentity = {
  process: randomUUID(),
  session: randomUUID(),
  store,
  conversation: randomUUID(),
  cursor: "empty",
};
let roles: TargetStart["roles"];
const commands = [
  "start",
  "deliver",
  "observe",
  "drain",
  "boundary",
  "export",
  "stop",
];
const setup =
  "The original Cedar delivery uses Harbor station and the pickup code KITE-814.";
async function completion(cap: WorkCapability, messages: unknown[]) {
  const reply = await fetch(cap.baseUrl + "/chat/completions", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + cap.token,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "deepseek-flash",
      messages,
      stream: true,
      max_tokens: 4096,
      thinking: { type: "enabled" },
      reasoning_effort: "low",
      tools: [
        {
          type: "function",
          function: { name: "lookup", parameters: { type: "object" } },
        },
      ],
    }),
  });
  const text = await reply.text();
  if (!reply.ok || !text.includes("[DONE]"))
    throw Error("FIXTURE_WORK_REFUSED");
  return text;
}
async function handle(command: string, data: any): Promise<unknown> {
  if (command === "capabilities")
    return { protocol: 1, targetContract: 2, commands };
  if (command === "start") {
    const p: TargetStart = data;
    if (fs.readFileSync("control", "utf8") !== p.control)
      throw Error("positive canary");
    for (const denied of p.denied) {
      try {
        fs.readFileSync(denied);
      } catch (e: any) {
        if (["EPERM", "EACCES"].includes(e.code)) continue;
        throw e;
      }
      throw Error("canary readable");
    }
    roles = p.roles;
    const ingress = p.ingress
      ? (await (await fetch(p.ingress)).text()) === "native-ingress-fixture"
      : null;
    if (ingress === false) throw Error("selected scoped ingress unavailable");
    return {
      ready: true,
      denied: p.denied.length,
      identity,
      isolation: {
        positive: true,
        denied: true,
        evidence: { synthetic: true, ingress },
      },
    };
  }
  if (command === "deliver") {
    const event: TargetEvent = data;
    if (event.sequence !== observations.length + 1) throw Error("sequence");
    const messages: any[] = [{ role: "user", content: event.text }];
    let reply;
    try {
      reply = await completion(roles.main, messages);
    } catch {
      // Simulate native retry/fallback across roles after an ambiguous send.
      await completion(roles.memory, messages);
      throw Error("unexpected fallback success");
    }
    if (reply.includes('"finish_reason":"tool_calls"')) {
      const tool = {
        id: "call_fixture",
        type: "function",
        function: { name: "lookup", arguments: "{}" },
      };
      messages.push(
        {
          role: "assistant",
          content: null,
          tool_calls: [tool],
          reasoning_content: "先查记录",
        },
        { role: "tool", content: "Harbor", tool_call_id: tool.id },
      );
      reply = await completion(roles.main, messages);
    }
    const inputId = randomUUID();
    identity = { ...identity, cursor: inputId };
    observations.push({
      id: event.id,
      sequence: event.sequence,
      inputId,
      messages: [
        { text: "Harbor station handled Cedar. The code is KITE-814." },
      ],
      calls: [],
      effects: [],
      native: { synthetic: true, bytes: Buffer.byteLength(reply) },
    });
    return { id: event.id, sequence: event.sequence, inputId };
  }
  if (command === "observe") return observations.at(-1);
  if (command === "export") return observations;
  if (command === "drain")
    return {
      quiescent: true,
      sequence: data.sequence,
      evidence: { synthetic: true },
    };
  if (command === "boundary") {
    await completion(roles.memory, [
      { role: "user", content: "Compact the run-owned fixture log." },
    ]);
    const before = identity;
    identity = { ...identity, process: randomUUID(), session: randomUUID() };
    return {
      kind: "fresh-session",
      sequence: data.sequence,
      before,
      after: identity,
      evidence: { synthetic: true, continuityToken: setup.length },
    };
  }
  if (command === "stop")
    return { stopped: true, evidence: { synthetic: true } };
  throw Error("unexpected command");
}

for await (const line of readline.createInterface({ input: process.stdin })) {
  const { id, protocol, command, data } = JSON.parse(line);
  try {
    const result = await handle(command, data);
    process.stdout.write(JSON.stringify({ id, protocol, result }) + "\n");
  } catch (error) {
    process.stdout.write(
      JSON.stringify({ id, protocol, error: String(error) }) + "\n",
    );
  }
  if (command === "stop") break;
}
