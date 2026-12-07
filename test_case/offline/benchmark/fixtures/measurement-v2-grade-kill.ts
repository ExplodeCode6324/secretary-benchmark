/**
 * Test-only helper: grades a sealed run and SIGKILLs its own process on the Nth judge call,
 * reproducing a hard interruption of answer grading. `truncate=1` additionally leaves a partial
 * `reply.json` behind, which is the case a resume must skip without ever rewriting it.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  gradeV2,
  loadScoringPackage,
  type Judge,
  type JudgeRequest,
  type JudgeReply,
} from '../../../online/benchmark/measurement/v2/scoring.ts';
import { loadPlan } from '../../../online/benchmark/measurement/v2/store.ts';

const [root, c2, killAt, truncate, revision = 'fixture-r1'] = process.argv.slice(2);
if (!root || !c2 || !killAt) throw Error('USAGE: grade-kill <root> <c2> <judge-call> [truncate] [revision]');
const plan = loadPlan(root);
const pkg = loadScoringPackage(plan, c2);
const route = plan.judge;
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

const judge: Judge = {
  route,
  revision,
  async evaluate(request, directory) {
    calls++;
    if (calls === Number(killAt)) {
      if (truncate === '1') fs.writeFileSync(path.join(directory, 'reply.json'), '{"raw":"');
      process.kill(process.pid, 'SIGKILL');
    }
    return reply(request);
  },
};

await gradeV2(root, c2, judge);
