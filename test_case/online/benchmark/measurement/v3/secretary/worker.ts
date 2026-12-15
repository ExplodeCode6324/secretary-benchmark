// Only this isolated process loads the new product. It receives one routed
// input at a time and has no access to host scoring or evidence directories.
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { spawnSync } from "node:child_process";
import { getModel } from "@earendil-works/pi-ai/compat";
import type {
  Context,
  ModelCall,
} from "../../../../../../sut/secretary-v3/src/pi_secretary/src/contracts.ts";
import type { App } from "../../../../../../sut/secretary-v3/src/pi_secretary/src/app.ts";
import type { AgentTool } from "../../../../../../sut/secretary-v3/src/pi_secretary/src/model.ts";
import type { BudgetRole } from "../../../../../../sut/secretary-v3/src/pi_secretary/src/budget.ts";
const root =
  (process.env.BENCHMARK_UNIT_CORE ?? "../../../../../../sut/secretary-v3") +
  "/src/pi_secretary/src/";
const {
  App: Product,
}: typeof import("../../../../../../sut/secretary-v3/src/pi_secretary/src/app.ts") =
  await import(root + "app.ts");
const {
  serveCore,
}: typeof import("../../../../../../sut/secretary-v3/src/pi_secretary/src/api-v1.ts") =
  await import(root + "api-v1.ts");
const {
  roleModel,
}: typeof import("../../../../../../sut/secretary-v3/src/pi_secretary/src/model.ts") =
  await import(root + "model.ts");
const {
  budgetConfig,
  requestBudget,
  summaryOutputBudget,
}: typeof import("../../../../../../sut/secretary-v3/src/pi_secretary/src/budget.ts") =
  await import(root + "budget.ts");
import {
  blockedState,
  pumpRetry,
  settle,
  timerResult,
  workerTiming,
  type WorkerTiming,
} from "./native.ts";
import { deliveryQuiescent } from "../../native-state.ts";
import type { Profile } from "../contract.ts";
import { rolePolicy, workerEnvironment } from "./environment.ts";

let app: App | undefined;
let timer = false;
let server: Awaited<ReturnType<typeof serveCore>> | undefined;
function installTools(
  instance: App,
  tools: AgentTool[],
  bridge: { baseUrl: string; token: string },
) {
  // v2 Main-only test tool seam. Never intercept Scheduler or Task.
  const host = instance.host as unknown as {
    tools: (...p: unknown[]) => AgentTool[];
  };
  const getTools = host.tools.bind(host);
  host.tools = (...args) => [
    ...getTools(...args),
    ...tools.map((spec) => ({
      ...spec,
      label: spec.name,
      async execute(toolCallId: string, args: unknown) {
        const r = await fetch(bridge.baseUrl + "/tool", {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(5000),
          headers: {
            authorization: "Bearer " + bridge.token,
            "content-type": "application/json",
          },
          body: JSON.stringify({ tool: spec.name, toolCallId, args }),
        });
        if (!r.ok) throw Error("S_TOOL_BRIDGE");
        const details = await r.json();
        return {
          content: [{ type: "text" as const, text: JSON.stringify(details) }],
          details,
        };
      },
    })),
  ];
}
async function open(data: any) {
  if (app || fs.readFileSync("control", "utf8") !== data.control)
    throw Error("S_START_CONTROL");
  const check = spawnSync(
    process.execPath,
    [
      "-e",
      `
    const fs=require('fs'),net=require('net');
    for(const fn of [()=>fs.readFileSync(process.argv[1]),()=>fs.writeFileSync(process.argv[1],"x")]){
      try{fn();process.exit(2)}catch(e){if(!["EPERM","EACCES"].includes(e.code))process.exit(3)}
    }
    const s=net.connect(+process.argv[2],"127.0.0.1");s.on("connect",()=>process.exit(4));
    s.on("error",e=>process.exit(["EPERM","EACCES"].includes(e.code)?0:5));
  `,
      data.denied,
      String(data.deniedPort),
    ],
    { timeout: 5000 },
  );
  if (check.status !== 0) throw Error("S_CONTAINMENT:" + check.status);
  const profile = data.profile as Profile;
  Object.assign(process.env, workerEnvironment(profile, data.env));
  if (budgetConfig().policy !== rolePolicy) throw Error("S_POLICY_VERSION");
  // Task sandbox must block this facility's actual nonstandard port.
  process.env.PGPORT = new URL(data.dsn).port;
  const choose = (role: "main" | "task") => {
    const b = profile.roles.find((b) => b.role === role)!;
    const model = getModel(
      b.provider as Parameters<typeof getModel>[0],
      b.model as never,
    );
    if (
      !model ||
      model.api !== "openai-completions" ||
      model.id !== b.model ||
      model.provider !== b.provider ||
      model.contextWindow !== b.catalogWindow ||
      model.maxTokens !== b.catalogOutput ||
      !/^http:\/\/127\.0\.0\.1:\d+\/v1$/.test(data.endpoint)
    )
      throw Error("S_CATALOG");
    if (b.provider === "opencode-go") {
      // Test-only map from the accepted #125 driver, on the loopback route.
      if (
        model.id !== "deepseek-v4.1-flash" ||
        model.thinkingLevelMap?.off !== null ||
        model.baseUrl !== "https://opencode.ai/zen/go/v1"
      )
        throw Error("S_GO_CATALOG");
      return roleModel(
        {
          ...model,
          baseUrl: data.endpoint,
          thinkingLevelMap: { ...model.thinkingLevelMap, off: "none" },
        },
        data.token,
        role,
      );
    }
    return roleModel({ ...model, baseUrl: data.endpoint }, data.token, role);
  };
  const main = choose("main"),
    task = choose("task");
  const budgets = profile.roles.map((b) => {
    const role = b.role as BudgetRole;
    const model = role === "task" ? task.model : main.model;
    return {
      role,
      provider: model.provider,
      model: model.id,
      config: budgetConfig(role),
      empty: requestBudget(model, [], { role }),
      ...(["summary", "alignment"].includes(role)
        ? {
            summary: [
              summaryOutputBudget(model, 1, role),
              summaryOutputBudget(model, 2, role),
            ],
          }
        : {}),
    };
  });
  app = await Product.open(
    path.join(process.cwd(), "core"),
    { main, task },
    data.dsn,
  );
  if (data.tools.length) installTools(app, data.tools, data.bridge);
  timer = data.driver === "timer";
  server = timer
    ? await serveCore(app, data.port)
    : await serveCore(app, data.port, undefined, { pump: false });
  return { endpoint: server.endpoint, budgets, containment: true, timer };
}
async function handle(command: string, data: any, timing?: WorkerTiming) {
  if (command === "start") return open(data);
  if (!app || !server) throw Error("S_NOT_STARTED");
  if (command === "blocked") {
    const native = blockedState(app);
    if (!data.inventory) return native;
    const list = (type: "Operation" | "AuthorizationRequest") =>
      app!.store.all(type).map(({ id, revision }) => ({ id, revision }));
    return {
      native,
      inventory: {
        operations: list("Operation"),
        authorizations: list("AuthorizationRequest"),
      },
    };
  }
  if (timer && (command === "retry" || command === "advance"))
    throw Error("S_TIMER_ONLY");
  if (command === "activity" && timer) {
    const a = app.activitySnapshot();
    return {
      quiet: deliveryQuiescent(a) && app.host.withdrawalIdle,
      state: app.host.session.state,
      sequence: app.store.sequence,
      busy: a.activities.some((x) => x.status === "running"),
    };
  }
  if (command === "timer-result" && timer) return timerResult(app, data.first);
  if (command === "retry")
    return pumpRetry(app, data.first, data.deadline, timing);
  if (command === "assembly") {
    const { store } = app;
    if (store.journalDigestAt(data.sequence) !== data.digest)
      throw Error("S_ASSEMBLY_WATERMARK");
    return data.ids.map((id: string) => {
      const call = store.get<ModelCall>("ModelCall", id);
      const context = store.get<Context>("Context", call.context_id);
      if (context.call_id !== id) throw Error("S_CONTEXT_CALL");
      return { id, context: context.id, budget: context.request_budget };
    });
  }
  if (command === "stop") {
    await server.close();
    server = undefined;
    app = undefined;
    return true;
  }
  if (command === "deliver") {
    const { producer, request, text, route, kind } = data;
    let inputId: string | undefined, channel: string;
    if (producer === "MASTER") {
      const { service } = server;
      const receipt = service.command(service.principal, "messages", {
        request_id: request,
        text,
      });
      inputId = receipt.resource_ids.find((r) => r.type === "Input")?.id;
      channel = "messages:MASTER" + (kind === "input" ? "(" + route + ")" : "");
    } else {
      if (!["ENVIRONMENT", "SCHEDULER"].includes(producer))
        throw Error("S_PRODUCER");
      const accepted = app.host.accept(text, request, producer);
      if (accepted.producer !== producer) throw Error("S_PRODUCER");
      inputId = accepted.id;
      channel = "host.accept:" + accepted.producer + "(" + route + ")";
    }
    if (!inputId) throw Error("S_NO_INPUT");
    if (!timer) await settle(app);
    return { inputId, channel, producer, text, request };
  }
  if (command === "advance") {
    await settle(app);
    return { quiescent: deliveryQuiescent(app.activitySnapshot()) };
  }
  throw Error("S_COMMAND");
}

try {
  for await (const line of readline.createInterface({ input: process.stdin })) {
    const { id, command, data } = JSON.parse(line);
    const timing = command === "retry" ? workerTiming() : undefined;
    try {
      const result = await handle(command, data, timing);
      process.stdout.write(JSON.stringify({ id, data: result, timing }) + "\n");
    } catch (error) {
      console.error(
        error instanceof Error
          ? error.stack?.replace(/[a-f0-9]{64}/g, "[digest]")
          : "S_FAILURE",
      );
      process.stdout.write(
        JSON.stringify({ id, failure: true, timing }) + "\n",
      );
    }
    if (command === "stop") break;
  }
} finally {
  if (server) await server.close();
  else if (app) await app.close();
}
