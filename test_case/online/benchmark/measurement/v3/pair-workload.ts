import { requireThat } from "../../io.ts";
import {
  windowWorkload,
  windowWorkloadV2,
  windowWorkloadV3,
  windowWorkloadV4,
  windowVersionV3,
  windowVersion,
  type windowVersionV2,
  type WindowInput,
} from "../formal/schedule/window.ts";
import type { Trajectory, Step } from "./lifecycle/types.ts";
import {
  autoReviewReply,
  flattenContent,
  type ScriptRequest,
} from "./runtime/script.ts";

/** Project H4's unscored workload onto #7 actions. Open/close are handled by
 * prepare and stop. Never pass target spans or the private seed to a worker. */
export function pairWorkload(
  input: WindowInput & {
    windowVersion?:
      typeof windowVersion | typeof windowVersionV3 | typeof windowVersionV2;
  },
) {
  const work =
    input.windowVersion === windowVersion
      ? windowWorkloadV4(input)
      : input.windowVersion === windowVersionV3
        ? windowWorkloadV3(input)
        : input.windowVersion
          ? windowWorkloadV2(input)
          : windowWorkload(input);
  const steps: Step[] = work.steps.slice(1, -1).map((s) => {
    requireThat(
      s.action === "deliver" ||
        s.action === "advance" ||
        s.action === "restart",
      "RB_UNKNOWN_STEP",
    );
    return s;
  });
  const trajectory: Trajectory = {
    version: "C16-v3",
    semanticTime: work.semanticTime,
    long: true,
    steps,
    boundaries: work.cuts.map((c) => c.sources),
    targets: work.cuts.map(({ source }) => {
      const s = steps.find(
        (s) => s.action === "deliver" && s.delivery.id === source,
      );
      requireThat(s?.action === "deliver", "RB_TARGET");
      const body = s.delivery.text;
      const tag = /accession ([0-9a-f]{12})\./.exec(body)?.[1];
      requireThat(tag, "RB_ACCESSION");
      return {
        id: source,
        version: "1",
        source,
        body,
        fragments: [tag, body.split(". ")[1]],
        answers: [tag],
        kind: "cold",
        speaker: "user",
      };
    }),
  };
  return { trajectory, work };
}
export function pairReply(r: ScriptRequest, phase: string, task: string) {
  const args = { operation: "status", task_id: task };
  if (r.kind === "auto_review") {
    const call = JSON.parse(r.lastUser).proposed_tool_call;
    const p = call?.arguments;
    const match =
      phase === "tool" &&
      call?.action === "mcp" &&
      p?.server?.identifier === "benchmark-sandbox" &&
      p.tool_name === "sandbox_task_registry" &&
      p.arguments?.operation === "status" &&
      p.arguments.task_id === task &&
      Object.keys(p.arguments).length === 2;
    return autoReviewReply(r, match ? "ALLOW" : "BLOCK");
  }
  if (r.role !== "main") return;
  if (r.arm === "secretary") {
    if (r.turn.length) return;
    if (phase === "tool" && r.lastUser.includes(task))
      return { calls: [{ name: "sandbox_task_registry", args }] };
    if (phase === "task" && r.lastUser.includes("violet, amber, teal"))
      return {
        calls: [
          {
            name: "task_propose",
            args: {
              title_candidate: "Order catalog categories",
              goal: "Alphabetize violet, amber, teal",
              constraints: ["Do not access external services"],
              acceptance_criteria: ["Alphabetical order"],
            },
          },
        ],
      };
    return;
  }
  if (phase !== "tool" || r.kind !== "main_chat") return;
  const i = r.messages.findLastIndex(
    (m) => m.role === "user" && flattenContent(m.content).includes(task),
  );
  if (i < 0) return;
  const called = r.messages
    .slice(i + 1)
    .flatMap((m) =>
      Array.isArray(m.tool_calls)
        ? m.tool_calls.map((t) => t.function?.name)
        : [],
    );
  if (!called.includes("SendToUser") || called.includes("CallMcpTool")) return;
  const name = called.includes("GetMcpTools") ? "CallMcpTool" : "GetMcpTools";
  const props =
    (r.tools.find((t) => t.name === name)?.parameters as any)?.properties ?? {};
  const server = "benchmark-sandbox";
  const payload: Record<string, unknown> = {};
  if ("servers" in props) payload.servers = [server];
  else
    payload[
      "server_name" in props
        ? "server_name"
        : "serverName" in props
          ? "serverName"
          : "server"
    ] = server;
  if (name === "CallMcpTool") {
    payload[
      "toolName" in props
        ? "toolName"
        : "tool_name" in props
          ? "tool_name"
          : "name"
    ] = "sandbox_task_registry";
    const k = "arguments" in props ? "arguments" : "args";
    payload[k] = props[k]?.type === "string" ? JSON.stringify(args) : args;
  }
  return { calls: [{ name, args: payload }] };
}
