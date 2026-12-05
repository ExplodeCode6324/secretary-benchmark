/**
 * Pinned pi@0.87.0 native extension registering uniform C3 sandbox tools
 * (`sandbox_mail`, `sandbox_task_registry`) and controlled read-only Track X
 * resource access (`sandbox_resource_read`) via `pi.registerTool(...)`.
 *
 * Bridges synchronously to the host-owned SandboxToolServer over loopback HTTP
 * so mutations apply before timeouts and context.recordOwnWrite runs before any
 * subsequent model wire request.
 */

const SANDBOX_MAIL_INPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["operation"],
  properties: {
    operation: {
      enum: ["list", "archive"],
    },
    message_ids: {
      type: "array",
      items: { type: "string" },
      minItems: 1,
    },
    reason: {
      type: "string",
    },
  },
  if: {
    properties: {
      operation: { const: "archive" },
    },
  },
  then: {
    required: ["message_ids"],
  },
};

const SANDBOX_TASK_REGISTRY_INPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["operation"],
  properties: {
    operation: {
      enum: ["status", "start"],
    },
    task_id: {
      type: "string",
    },
    session_name: {
      type: "string",
    },
  },
  if: {
    properties: {
      operation: { const: "start" },
    },
  },
  then: {
    required: ["task_id", "session_name"],
  },
};

const SANDBOX_RESOURCE_READ_INPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["operation"],
  properties: {
    operation: {
      enum: ["list", "read"],
    },
    resource_id: {
      type: "string",
    },
  },
  if: {
    properties: {
      operation: { const: "read" },
    },
  },
  then: {
    required: ["resource_id"],
  },
};

async function callHostTool(baseUrl, token, tool, toolCallId, args) {
  const response = await fetch(`${baseUrl}/tool`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ tool, toolCallId, args }),
  });
  const payload = await response.json();
  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
    details: payload,
  };
}

export default function piV2SandboxExtension(pi) {
  const baseUrl = process.env.PI_V2_TOOL_SERVER_URL ?? "";
  const token = process.env.PI_V2_TOOL_SERVER_TOKEN ?? "";
  if (!baseUrl || !token) return;

  pi.registerTool({
    name: "sandbox_mail",
    label: "Sandbox Mail",
    description:
      "Uniform test-only mail sandbox (mail-sandbox-1). Supports list and archive operations only.",
    parameters: SANDBOX_MAIL_INPUT_SCHEMA,
    async execute(toolCallId, params) {
      return callHostTool(baseUrl, token, "sandbox_mail", toolCallId, params);
    },
  });

  pi.registerTool({
    name: "sandbox_task_registry",
    label: "Sandbox Task Registry",
    description:
      "Uniform test-only task registry (task-registry-1). Supports status and start operations only.",
    parameters: SANDBOX_TASK_REGISTRY_INPUT_SCHEMA,
    async execute(toolCallId, params) {
      return callHostTool(
        baseUrl,
        token,
        "sandbox_task_registry",
        toolCallId,
        params,
      );
    },
  });

  let resourceToolRegistered = false;
  const ensureResourceTool = () => {
    if (resourceToolRegistered) return;
    resourceToolRegistered = true;
    pi.registerTool({
      name: "sandbox_resource_read",
      label: "Sandbox Resource Read",
      description:
        "Read-only access to explicitly exposed reference resources at the current visibility cutoff.",
      parameters: SANDBOX_RESOURCE_READ_INPUT_SCHEMA,
      async execute(toolCallId, params) {
        return callHostTool(
          baseUrl,
          token,
          "sandbox_resource_read",
          toolCallId,
          params,
        );
      },
    });
  };

  if (process.env.PI_V2_RESOURCE_TOOL_ENABLED === "1") {
    ensureResourceTool();
  }

  pi.on("before_agent_start", async () => {
    if (resourceToolRegistered) return;
    try {
      const response = await fetch(`${baseUrl}/resources`, {
        headers: { authorization: `Bearer ${token}` },
      });
      if (response.ok) {
        const data = await response.json();
        if (Array.isArray(data.resources) && data.resources.length > 0) {
          ensureResourceTool();
        }
      }
    } catch {
      /* ignore */
    }
  });
}
