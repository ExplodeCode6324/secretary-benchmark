/**
 * Test-only helper: grades a sealed run with a scripted judge and can SIGKILL its own process,
 * reproducing the hard interruptions a real E2 grade must survive.
 *
 *   <root> <c2> <spec-json>
 *
 *   {
 *     revision?: string, concurrency?: number,
 *     regrades?: string, scope?: 'all' | 'infra-only',
 *     killAtCall?: number,   // SIGKILL on this judge call instead of answering it
 *     killAfterMs?: number,  // SIGKILL after this delay, leaving in-flight calls unanswered
 *     truncate?: boolean,    // with killAtCall: leave a partially written reply.json behind
 *     calls?: ({delayMs?: number; throw?: string} | null)[]
 *   }
 *
 * `throw` throws inside evaluate() without ever producing a reply, which is how the native judge
 * reports identity/revision drift and HTTP failures.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  gradeV2,
  loadScoringPackage,
  type Judge,
  type JudgeReply,
  type JudgeRequest,
} from '../../../online/benchmark/measurement/v2/scoring.ts';
import { loadPlan } from '../../../online/benchmark/measurement/v2/store.ts';

const [root, c2, specArg] = process.argv.slice(2);
if (!root || !c2) throw Error('USAGE: grade-kill <root> <c2> <spec-json>');
const spec = specArg ? JSON.parse(specArg) : {};
const plan = loadPlan(root);
const pkg = loadScoringPackage(plan, c2);
const route = plan.judge;
const revision: string = spec.revision ?? 'fixture-r1';
let calls = 0;

function reply(request: JudgeRequest): JudgeReply {
  if (request.kind === 'control') {
    const control = pkg.controls.find((c) => c.control_id === request.id)!;
    return {
      model: route.model,
      revision,
      raw: JSON.stringify({
        packet_sha256: request.packetHash,
        results: control.expected_item_outcomes.map((e) => ({
          qid: e.qid,
          status: e.expected_status,
          reason: 'scripted control protocol fixture',
        })),
      }),
    };
  }
  const packet = JSON.parse(request.query.split('\nPACKET=')[1]);
  return {
    model: route.model,
    revision,
    raw: JSON.stringify({
      packet_sha256: request.packetHash,
      c2_status: 'PASS',
      reason: 'scripted protocol fixture only',
      results: packet.items.map((i: any) => ({
        question_id: i.question_id,
        abstained: false,
        facts: i.reference_facts.map((f: any) => ({ id: f.id, verdict: 'SUPPORTED', quote: i.answer, reason: 'scripted' })),
        assertions: [],
      })),
    }),
  };
}

if (spec.killAfterMs) setTimeout(() => process.kill(process.pid, 'SIGKILL'), spec.killAfterMs);

const judge: Judge = {
  route,
  revision,
  async evaluate(request, directory) {
    const call = ++calls;
    const step = spec.calls?.[call - 1] ?? {};
    if (step.delayMs) await new Promise((resolve) => setTimeout(resolve, step.delayMs));
    if (spec.killAtCall === call) {
      if (spec.truncate === true) fs.writeFileSync(path.join(directory, 'reply.json'), '{"raw":"');
      process.kill(process.pid, 'SIGKILL');
    }
    if (step.throw) throw Error(step.throw);
    return reply(request);
  },
};

await gradeV2(root, c2, judge, {
  concurrency: spec.concurrency ?? 1,
  ...(spec.regrades ? { regrades: spec.regrades } : {}),
  ...(spec.scope ? { scope: spec.scope } : {}),
});
