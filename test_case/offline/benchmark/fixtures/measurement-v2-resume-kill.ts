/**
 * Test-only helper: resumes a run and kills its own process on the first delivery of one
 * arm-run, reproducing a hard interruption (dispatch intent on disk, no observation, no seal).
 */
import path from 'node:path';
import {resumeV2} from '../../../online/benchmark/measurement/v2/runner.ts';
import type {Arm,Evidence,TargetFactory} from '../../../online/benchmark/measurement/v2/contract.ts';

const [root, killAt] = process.argv.slice(2);
if (!root || !killAt) throw Error('USAGE: resume-kill <root> <arm-run index>');
const evidence = (): Evidence => ({adapter_exposed: {sandbox_mail: true, sandbox_task_registry: true}, effects: []});
const factory = (arm: Arm): TargetFactory => async (context) => ({
  deliver: async (delivery) => {
    if (Number(path.basename(context.root)) === Number(killAt)) process.kill(process.pid, 'SIGKILL');
    return {deliveryId: delivery.id, delivered: true, messages: delivery.kind === 'probe' ? [{id: 'msg-' + delivery.id, text: 'answer', deliveryId: delivery.id}] : [], idle: true};
  },
  snapshot: async () => evidence(),
  exposeResource: async () => ({status: 'PASS' as const}),
  boundary: async (boundary) => ({id: boundary.id, kind: boundary.kind, status: 'UNRESOLVED' as const}),
  ownWriteResult: async () => ({delivered: false, reason_code: 'NO_MODEL_WRITE'}),
  close: async () => {},
});
await resumeV2(root, {secretary: factory('secretary'), prokbot: factory('prokbot'), pi: factory('pi')});
