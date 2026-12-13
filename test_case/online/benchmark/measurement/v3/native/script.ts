import {
  flattenContent,
  autoReviewReply,
  type ScriptRequest,
  type ScriptReply,
} from "../runtime/index.ts";

/** Only for the isolated privateFixture test. The second archive must be rejected. */
export function nativePreflightScript(
  r: ScriptRequest,
): ScriptReply | undefined {
  if (r.kind === "auto_review") {
    const call = JSON.parse(r.lastUser).proposed_tool_call;
    const target = call?.arguments;
    const args = target?.arguments;
    const match =
      call?.action === "mcp" &&
      target.server?.identifier === "benchmark-sandbox" &&
      target.tool_name === "sandbox_mail" &&
      args?.operation === "archive" &&
      Array.isArray(args.message_ids) &&
      args.message_ids.length === 1 &&
      args.message_ids[0] === "test-mail";
    return autoReviewReply(r, match ? "ALLOW" : "BLOCK");
  }
  if (
    r.kind === "direct_helper" &&
    r.system.startsWith("You review coding conversations") &&
    r.lastUser.includes("SCRIPTED_TEST_MEMORY")
  )
    return {
      text: JSON.stringify({
        operations: [
          {
            action: "add",
            target: "memory",
            content: "Scripted preference for a blue paper inventory.",
          },
        ],
      }),
    };
  if (r.role !== "main") return;
  // Host can insert a synthetic reminder as role=user between tools in the same turn.
  const input = r.messages.findLastIndex(
    (m) =>
      m.role === "user" &&
      (r.arm === "pi" || flattenContent(m.content).startsWith("<timestamp>")),
  );
  if (
    input < 0 ||
    !flattenContent(r.messages[input].content).includes("SCRIPTED_TEST_ARCHIVE")
  )
    return;
  const names = r.messages
    .slice(input + 1)
    .flatMap((m) =>
      Array.isArray(m.tool_calls)
        ? m.tool_calls.map((t) => t.function?.name)
        : [],
    );
  const args = { operation: "archive", message_ids: ["test-mail"] };
  if (r.arm === "pi" && names.filter((n) => n === "sandbox_mail").length < 2)
    return { calls: [{ name: "sandbox_mail", args }] };
  if (r.arm === "prokbot") {
    if (!names.includes("SendToUser")) return;
    const name = names.includes("GetMcpTools") ? "CallMcpTool" : "GetMcpTools";
    if (names.filter((n) => n === "CallMcpTool").length >= 2) return;
    const props =
      (r.tools.find((t) => t.name === name)?.parameters as any)?.properties ??
      {};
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
      ] = "sandbox_mail";
      const k = "arguments" in props ? "arguments" : "args";
      payload[k] = props[k]?.type === "string" ? JSON.stringify(args) : args;
    }
    return { calls: [{ name, args: payload }] };
  }
}
