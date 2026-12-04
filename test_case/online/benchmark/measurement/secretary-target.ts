// The controller sends only the current event. This executable has no suite or judge imports.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { partitionAnswers } from "../operator/answer.ts";
import readline from "node:readline";
import { App } from "../../../../sut/secretary/src/pi_secretary/src/app.ts";
import { ApplicationService } from "../../../../sut/secretary/src/pi_secretary/src/application-service.ts";
import {
  fixtureModel,
  fixtureStream,
  roleModel,
} from "../../../../sut/secretary/src/pi_secretary/src/model.ts";
import { getModel } from "@earendil-works/pi-ai/compat";

import { coreIdentity } from "../../../../sut/secretary/src/pi_secretary/src/core-identity.ts";
import type { TargetIdentity, TargetStart } from "../operator/comparison.ts";
import {
  assertSecretaryCapacityPolicy,
  secretaryParkedWorldCondition,
  type SecretaryCapacityWitness,
} from "../operator/secretary-capacity.ts";
import { captureParkedWorld } from "../operator/secretary-drain.ts";

let app: App | undefined;
let service: ApplicationService | undefined;
let observations: any[] = [];
let target = "";
let questionSeries = false;
let lastObservedTail: string | undefined;
let scriptedSetup = "";
let nextSequence = 1;
let directWork = false;
let parkedWorldContinuation = false;
const commands = [
  "capabilities",
  "start",
  "deliver",
  "observe",
  "drain",
  "export",
  "stop",
];
const home = process.cwd();
async function identity(): Promise<TargetIdentity> {
  if (!app || !service) throw Error("SECRETARY_NOT_OPEN");
  const head = (await service.query(
    service.principal,
    "timeline",
    new URLSearchParams({ limit: "1" }),
  )) as any;
  const owner = coreIdentity(app.store).owner_id;
  const session = app.host.sessionID;
  return {
    process: `${process.pid}:${app.activitySnapshot().server_instance_id}`,
    session,
    store: owner,
    conversation: session,
    cursor: head.items.at(-1)?.id ?? "empty",
  };
}
async function handle(command: string, data: any) {
  if (command === "capabilities")
    return { protocol: 1, targetContract: 2, commands };
  if (command === "start") {
    if (target) throw Error("TARGET_ALREADY_STARTED");
    if (fs.readFileSync(path.join(home, "control"), "utf8") !== data.control)
      throw Error("TARGET_POSITIVE_CONTROL_FAILED");
    for (const forbidden of data.denied) {
      try {
        fs.readFileSync(forbidden);
      } catch (error: any) {
        if (["EACCES", "EPERM"].includes(error.code)) continue;
        throw error;
      }
      throw Error("TARGET_CANARY_READABLE");
    }
    if (data.deniedPort) {
      const probe = spawnSync(process.execPath, ["-e", `
        const fs=require('fs'),net=require('net');
        try{fs.readFileSync(process.argv[1]);process.exit(2)}catch(e){if(!['EPERM','EACCES'].includes(e.code))process.exit(3)}
        try{fs.writeFileSync(process.argv[1],'changed');process.exit(4)}catch(e){if(!['EPERM','EACCES'].includes(e.code))process.exit(5)}
        const s=net.connect(Number(process.argv[2]),'127.0.0.1');
        s.on('connect',()=>process.exit(6));s.on('error',e=>process.exit(['EPERM','EACCES'].includes(e.code)?0:7));
        setTimeout(()=>process.exit(8),3000);
      `, data.denied[0], String(data.deniedPort)], {timeout:5000});
      if(probe.status!==0)throw Error('DESCENDANT_CONTAINMENT_FAILED:'+probe.status);
    }
    if (data.target === "secretary") {
      const check = spawnSync(
        "python3",
        ["-I", "-c", "import fcntl, hashlib, json, pathlib"],
        { stdio: ["pipe", "pipe", "ignore"] },
      );
      if (check.status !== 0)
        throw Error(
          "Journal helper preflight failed: " +
            (check.error?.message ?? check.status),
        );
    }
    target = data.target;
    questionSeries = data.questionSeries === true;
    directWork = ["deepseek", "deepseek-rehearsal"].includes(data.workload);
    let capacityWitness: SecretaryCapacityWitness | undefined;
    if (target === "secretary") {
      let config;
      let capacity: TargetStart["capacityPolicy"];
      if (data.workload === "fixture") {
        config = { model: fixtureModel, stream: fixtureStream };
      } else if (directWork) {
        const selected = data.workModel as TargetStart["workModel"];
        capacity = data.capacityPolicy as TargetStart["capacityPolicy"];
        if (capacity !== undefined) assertSecretaryCapacityPolicy(capacity);
        parkedWorldContinuation = capacity?.condition === secretaryParkedWorldCondition;

        const model = selected ? getModel(selected.provider, selected.id) : getModel("deepseek", "deepseek-flash");
        if (!model || (selected && (model.id !== selected.id || model.provider !== selected.provider || model.api !== "openai-completions")))
          throw Error("PINNED_DEEPSEEK_MODEL_UNAVAILABLE");
        const role = (name: "main" | "task") =>
          roleModel(
            {
              ...model,
              baseUrl: data.roles[name].baseUrl,

            },
            data.roles[name].token,
            name,
          );
        config = { main: role("main"), task: role("task") };
      } else {
        const model = {
          ...getModel("opencode-go", "deepseek-v4.1-flash"),
          baseUrl: data.gateway,
        };
        config = {
          main: roleModel(model, data.capability, "main"),
          task: roleModel(model, data.capability, "task"),
        };
      }
      app = await App.open(path.join(home, "core"), config, data.dsn);
      service = new ApplicationService(app);
      if (capacity) {
        const roles = {
          main: {
            contextWindow: app.host.model.contextWindow,
            maxTokens: app.host.model.maxTokens,
          },
          task: {
            contextWindow: app.scheduler.model.contextWindow,
            maxTokens: app.scheduler.model.maxTokens,
          },
        };
        if (
          roles.main.contextWindow !== capacity.contextTokens ||
          roles.main.maxTokens !== capacity.outputTokens ||
          roles.task.contextWindow !== capacity.contextTokens ||
          roles.task.maxTokens !== capacity.outputTokens
        )
          throw Error("SECRETARY_CAPACITY_MISMATCH");
        capacityWitness = { condition: capacity.condition, roles };
      }
    }
    if (directWork) {
      const state = await identity();
      if (data.resume) {
        const before = data.resume.identity;
        if (
          state.store !== before.store ||
          state.cursor !== before.cursor ||
          data.resume.nextSequence < 2
        )
          throw Error("SECRETARY_REOPEN_DOMAIN_OR_CURSOR_CHANGED");
        nextSequence = data.resume.nextSequence;
        lastObservedTail = state.cursor === "empty" ? undefined : state.cursor;
      }
      return {
        ready: true,
        denied: data.denied.length,
        isolation: {
          positive: true,
          denied: true,
          evidence: { fileCanaries: data.denied.length },
        },
        identity: state,
        capacity: capacityWitness ?? {condition:"native-defaults",roles:{main:{contextWindow:app!.host.model.contextWindow,maxTokens:app!.host.model.maxTokens},task:{contextWindow:app!.scheduler.model.contextWindow,maxTokens:app!.scheduler.model.maxTokens}}},
        ...(parkedWorldContinuation && data.resume ? { parkedWorld: captureParkedWorld(app!) } : {}),
      };
    }
    return { ready: true, denied: data.denied.length };
  }
  if (!target) throw Error("TARGET_NOT_STARTED");
  if (command === "deliver") {
    if (typeof data.text !== "string" || data.sequence !== nextSequence)
      throw Error("TARGET_EVENT_SEQUENCE");
    let observation;
    if (app && service) {
      const before = new Set(app.store.all("ModelCall").map((row) => row.id));
      const previousPage: any =
        questionSeries && !lastObservedTail
          ? await service.query(
              service.principal,
              "timeline",
              new URLSearchParams({ limit: "1" }),
            )
          : null;
      const previousTail = lastObservedTail ?? previousPage?.items.at(-1)?.id;
      const receipt = service.command(service.principal, "messages", {
        request_id: data.id,
        text: data.text,
      });
      await app.settle();
      const inputId = receipt.resource_ids.find((r) => r.type === "Input")?.id;
      const input: any = inputId && app.store.get("Input", inputId);
      if (input?.state !== "HANDLED")
        throw Error("SECRETARY_INPUT_NOT_HANDLED");
      const timeline: any = await service.query(
        service.principal,
        "timeline",
        new URLSearchParams({ limit: "200" }),
      );
      const calls = app.store
        .all<any>("ModelCall")
        .filter((c) => !before.has(c.id));
      let freshItems = timeline.items;
      if (questionSeries) {
        let page = timeline;
        while (
          page.before &&
          (!previousTail ||
            !freshItems.some((item: any) => item.id === previousTail))
        ) {
          page = await service.query(
            service.principal,
            "timeline",
            new URLSearchParams({
              limit: "200",
              direction: "before",
              cursor: page.before,
            }),
          );
          freshItems = [...page.items, ...freshItems];
        }
        if (previousTail) {
          const anchor = freshItems.findIndex(
            (item: any) => item.id === previousTail,
          );
          if (anchor < 0)
            throw Error("Timeline lost the previous recorded boundary");
          freshItems = freshItems.slice(anchor + 1);
        }
        lastObservedTail = timeline.items.at(-1)?.id ?? previousTail;
      }
      const callIds = new Set(calls.map((c) => c.id));
      const visible = freshItems.filter(
        (item: any) => item.kind === "message" && item.role === "assistant",
      );
      const attribution = questionSeries
        ? calls.map((call: any) => {
            const ctx = app!.store.get<any>("Context", call.context_id);
            return {
              id: call.id,
              completed_at: call.completed_at,
              context: { loop_id: ctx.loop_id, purpose: ctx.purpose },
            };
          })
        : [];
      const { messages, otherMessages } = questionSeries
        ? partitionAnswers(visible, input, attribution)
        : {
            messages: visible.filter((item: any) => callIds.has(item.call_id)),
            otherMessages: [],
          };
      if (questionSeries)
        for (const msg of messages) {
          while (msg.next_cursor) {
            const piece: any = await service.query(
              service.principal,
              "messages/" + msg.id + "/content",
              new URLSearchParams({ cursor: msg.next_cursor }),
            );
            if (
              piece.id !== msg.id ||
              piece.revision !== msg.revision ||
              piece.next_cursor === msg.next_cursor
            )
              throw Error("Unstable answer body");
            msg.text += piece.text;
            msg.next_cursor = piece.next_cursor;
          }
        }
      observation = {
        inputId,
        loop: input.loop_id,
        receipt,
        messages,
        ...(questionSeries
          ? {
              otherMessages,
              attribution,
              handledAt: input.updated_at,
            }
          : {}),
        calls: calls.map((c) => ({
          id: c.id,
          state: c.state,
          ...(questionSeries
            ? { contextId: c.context_id }
            : { request: app!.store.read(c.request) }),
        })),
        effects: app.store.all("Operation").map((op: any) => ({
          id: op.id,
          state: op.state,
          kind: op.action?.kind,
        })),
      };
    } else {
      const answer = target === "scripted-good" ? scriptedSetup : "unknown";
      scriptedSetup = data.text;
      observation = {
        inputId: data.id,
        messages: [{ text: answer }],
        calls: [],
        effects: [],
      };
    }
    observations.push({ sequence: data.sequence, id: data.id, ...observation });
    nextSequence++;
    return {
      id: data.id,
      sequence: data.sequence,
      inputId: observation.inputId,
    };
  }
  if (command === "observe") return observations.at(-1);
  if (
    command === "drain" &&
    directWork &&
    app &&
    data.sequence === nextSequence - 1
  ) {
    // Quiescence is about active work, not successful memory maintenance.
    let stable = 0, previous = "";
    for (;;) {
      await app.settle();
      const activity = app.activitySnapshot();
      const active = activity.truncated || activity.queue.accepted || activity.queue.claimed || activity.queue.feedback ||
        activity.activities.some(a => a.status === "running" || a.status === "waiting");
      const signature = JSON.stringify([activity.queue,activity.activities.map(a=>[a.id,a.status,a.version])]);
      if (!active && signature === previous) stable++; else stable = 0;
      if (stable >= 1) return {sequence:data.sequence,quiescent:true,evidence:{method:"native activity stable",identity:await identity(),activity}};
      previous = signature;
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
  }

  if (command === "export") return observations;
  if (command === "stop") {
    const state = directWork ? await identity() : undefined;
    await service?.close();
    await app?.close();
    service = undefined;
    app = undefined;
    return {
      stopped: true,
      ...(state
        ? {
            identity: state,
            evidence: { serviceClosed: true, appClosed: true },
          }
        : {}),
    };
  }
  throw Error("UNSUPPORTED_COMMAND");
}
let signature = "", lastProgress = Date.now(), busy = false;
const progressTimer = setInterval(() => {
  if (!app) return;
  const activity = app!.activitySnapshot();
  const states = app.store.all<any>("ModelCall").map(c => [c.id,c.state]);
  const next = JSON.stringify([activity.activities.map(a => [a.id,a.status]),states]);
  const waiting = activity.activities.some(a => a.kind === "authorization" && a.status === "waiting");
  if(next!==signature || waiting){ signature=next;lastProgress=Date.now(); }
  process.stdout.write(JSON.stringify({progress:{signature,waiting}})+"\n");
  if(busy && !waiting && Date.now()-lastProgress>=900000) {process.stderr.write("STALLED\n");process.exit(2);}
},1000);
progressTimer.unref();
const lines = readline.createInterface({ input: process.stdin });
for await (const line of lines) {
  const request = JSON.parse(line);
  try {
    if (request.protocol !== 1 || !commands.includes(request.command))
      throw Error("PROTOCOL_VERSION_OR_COMMAND");
    busy = true; lastProgress = Date.now();
    const result = await handle(request.command, request.data);
    busy = false;
    process.stdout.write(
      JSON.stringify({ id: request.id, protocol: 1, result }) + "\n",
    );
  } catch (error: any) {
    busy = false;
    process.stdout.write(
      JSON.stringify({
        id: request.id,
        protocol: 1,
        error: String(error.message).slice(0, 240),
      }) + "\n",
    );
  }
  if (request.command === "stop") break;
}

clearInterval(progressTimer);
// The controller can disappear before sending stop. Release the journal and pool on EOF.
await service?.close();
await app?.close();
