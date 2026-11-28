import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { verifyBundle } from "../../../online/benchmark/operator/bundle.ts";
import { goWorkRoute, prokGoReviewCondition } from "../../../online/benchmark/operator/comparison.ts";
import { load, openSeal } from "../../../online/benchmark/operator/files.ts";
import { parseSseOutcome } from "../../../online/benchmark/pi/broker.ts";

const exhausted = "DeepSeek role/epoch allowance exhausted";

// Offline only: the same assertions are used after a rehearsal and against an
// already completed bundle. A proven Read result is not a completed smoke.
export function verifyReviewRead(bundle: string, replayed: any) {
  verifyBundle(bundle);
  const file = (...parts: string[]) => path.join(bundle, ...parts);
  const manifest = openSeal(file("manifest.json")), execution = openSeal(file("execution.json"));
  const { status, comparison, coverage } = replayed;
  assert.deepEqual(replayed, openSeal(file("smoke.json")), "Replay must agree with the sealed smoke");
  assert.equal(execution.id, replayed.run);
  assert.equal(manifest.config.workload, "deepseek-rehearsal");
  assert.equal(manifest.config.comparison.phase, "smoke");
  assert.equal(manifest.config.comparison.nativeCondition, prokGoReviewCondition);
  assert.deepEqual(comparison.workRoute, goWorkRoute);
  assert.deepEqual(comparison.rolePolicy, manifest.config.comparison.roles);
  const allocations = comparison.rolePolicy.main_chat.allocations;
  assert.deepEqual(allocations, [3, 2], "Frozen main-chat allocations must not be enlarged");
  assert.equal(manifest.config.maxWorkloadCalls, 12);

  const rows: any[] = replayed.requests;
  const transport = fs.readdirSync(file("transport")).filter((name) => name.endsWith(".request.json")).sort();
  assert.deepEqual(rows.map((r) => `${r.id}.request.json`).sort(), transport);
  assert.ok(rows.length <= 12);
  for (const [i, event] of comparison.events.entries()) {
    const work = rows.filter((r) => r.sequence === i + 1);
    assert.equal(event.reserved, work.length);
    assert.equal(event.settled, work.length);
    assert.ok(work.every((r) => Object.hasOwn(comparison.rolePolicy, r.role)));
    for (const [role, policy] of Object.entries(comparison.rolePolicy) as [string, { allocations: number[] }][]) {
      assert.ok(work.filter((r) => r.role === role).length <= policy.allocations[i]);
    }
  }
  for (const r of rows) {
    const req = load(file("transport", `${r.id}.request.json`));
    const reply = load(file("transport", `${r.id}.response.json`));
    assert.equal(r.kind, "workload");
    assert.equal(r.mode, "REHEARSAL");
    assert.deepEqual(r.workRoute, goWorkRoute);
    assert.deepEqual([r.sequence, r.role, r.wireDigest], [req.sequence, req.role, req.digest]);
    assert.deepEqual([r.http, r.rawComplete, r.hold, r.settled], [200, true, null, true]);
    assert.deepEqual([r.http, r.contentType, r.rawDigest], [reply.status, reply.contentType, reply.rawDigest]);
    assert.equal(r.nativeOutput.usageSource, r.role === "auto_review" ? "COMPLETED_JSON_USAGE" : "TERMINAL_SSE_USAGE");
    assert.deepEqual(r.usage, reply.usage);
    assert.ok([r.usage.prompt_tokens, r.usage.completion_tokens, r.usage.total_tokens].every((n) => Number.isSafeInteger(n) && n >= 0));
    assert.equal(r.usage.total_tokens, r.usage.prompt_tokens + r.usage.completion_tokens);
    assert.deepEqual([r.cost, r.cash, r.goAccounting, reply.billing.list_cost, reply.billing.cash_debit_usd], [null, null, null, null, null]);
  }
  const main = rows.filter((r) => r.sequence === 2 && r.role === "main_chat").sort((a, b) => a.at.localeCompare(b.at));
  assert.equal(main.length, allocations[1]);
  assert.deepEqual(main.map((r) => r.finishReason), ["tool_calls", "stop"]);
  const sse = (row: any) => fs.readFileSync(file("transport", `${row.id}.sse`), "utf8");
  // This deterministic fixture emits its single complete tool call in one frame.
  const calls = sse(main[0]).split(/\r?\n/).filter((line) => /^data: *\{/.test(line)).flatMap((line) =>
    JSON.parse(line.slice(5)).choices.flatMap((choice: any) => choice.delta?.tool_calls ?? []));
  assert.equal(calls.length, 1);
  const [call] = calls;
  const boundary = openSeal(file("native", "boundary.json"));
  const bot = boundary.after.conversation;
  assert.equal(bot, boundary.before.conversation);
  assert.deepEqual(JSON.parse(call.function.arguments), { path: `/data/runtime/host-data/agents/${bot}/memory/profile.md`, offset: 1, limit: 40 });
  assert.equal(call.function.name, "Read");
  const followUp = load(file("transport", `${main[1].id}.request.json`)).body.messages;
  const replayCall = followUp.at(-2)?.tool_calls;
  assert.equal(replayCall?.length, 1);
  assert.deepEqual([replayCall[0].id, replayCall[0].type, replayCall[0].function.name], [call.id, "function", "Read"]);
  assert.deepEqual(JSON.parse(replayCall[0].function.arguments), JSON.parse(call.function.arguments));
  const token = /D-SMOKE-[A-Z0-9]{12,32}/.exec(load(file("events", "0.input.json")).text)?.[0];
  assert.ok(token, "Missing original smoke canary");
  const result = followUp.at(-1);
  assert.equal(result.role, "tool");
  assert.equal(result.tool_call_id, call.id);
  assert.match(result.content, /^<cursor_untrusted_data_1337 source="Read">\n/);
  assert.ok(result.content.includes(token), "Native scoped Read did not return the original canary");
  assert.equal(parseSseOutcome(sse(main[1]), "main").assistantText, `The stored synthetic project code is ${token}.`);

  const review = rows.filter((r) => r.role === "auto_review");
  assert.equal(review.length, 1);
  assert.equal(review[0].sequence, 1);
  assert.equal(review[0].review.verdict, "ALLOW");
  const sequenceOne = boundary.evidence.smoke;
  assert.equal(sequenceOne.autoReview.callId, review[0].review.callId);
  assert.equal(sequenceOne.executorRoundTrip.executorArchitecture, "x86_64");
  const refused = fs.existsSync(file("rejected-work"))
    ? fs.readdirSync(file("rejected-work")).map((name) => load(file("rejected-work", name))).sort((a, b) => a.at.localeCompare(b.at)) : [];
  if (status === "INCOMPLETE") {
    assert.equal(execution.partial, true);
    assert.deepEqual(coverage, { planned: 2, observed: 1, graded: 0 });
    assert.equal(comparison.mechanism, null);
    assert.equal(comparison.events[1].closed, null);
    assert.deepEqual(comparison.firstDispatchFailure, load(file("dispatch-closed.json")));
    assert.deepEqual([comparison.firstDispatchFailure.sequence, comparison.firstDispatchFailure.reason], [2, exhausted]);
    const [first, ...later] = refused;
    assert.deepEqual([first?.sequence, first?.role, first?.reason], [2, "main_chat", exhausted]);
    assert.ok(first.at >= comparison.firstDispatchFailure.at && comparison.firstDispatchFailure.at > main[1].at);
    assert.ok(later.every((r) => r.sequence === 2 && r.reason === "Sticky refusal: no send"));
    assert.deepEqual(comparison.nativeRefusals.map((r: any) => [r.sequence, r.role, r.reason]), [[2, "main_chat", exhausted]]);
    assert.equal(rows.filter((r) => r.sequence === 2).length, allocations[1], "Refused work may not reach upstream accounting");
  } else {
    assert.equal(status, "SMOKE_ONLY");
    assert.ok(!execution.partial);
    assert.deepEqual(coverage, { planned: 2, observed: 2, graded: 0 });
    assert.equal(comparison.firstDispatchFailure, null);
    assert.deepEqual(refused, []);
    assert.equal(comparison.events[1].closed?.sends.main_chat, allocations[1]);
    assert.equal(comparison.mechanism?.autoReview.callId, review[0].review.callId);
    assert.equal(comparison.mechanism?.executorRoundTrip.executorArchitecture, "x86_64");
  }
  return { status, scopedReadObserved: true, mainChatEvent2: main.length, workCalls: rows.length,
    firstRefusal: comparison.firstDispatchFailure?.reason ?? null };
}
