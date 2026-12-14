/** Single host-only integration boundary. No CLI, target, scorer or credential is loaded on import. */
export {
  go,
  assertJudgePair,
  formalDigest,
  freezeFormal,
  verifyFrozen,
  assertFormalSpec,
  isJudge,
  type FormalSpec,
  type FormalAction,
  type FrozenFormal,
  type CredentialRef,
} from "./contract.ts";
export type { FormalOptions } from "./authorization.ts";
export {
  prepareFormal,
  executeFormal,
  type FormalRun,
  type ExecutionOptions,
} from "./run.ts";
export {
  formalRoot,
  formalPrefix,
  statusFormal,
  stopFormal,
  sealFormal,
  verifyFormal,
  exportFormal,
  type Recovery,
} from "./journal.ts";
export { startFormalCapture, type FormalCapture } from "./capture.ts";
export {
  sendFormal,
  type FormalCaptureOptions,
  type FormalWire,
  type JudgeRequest,
} from "./transport.ts";
export { parseResponse } from "./wire.ts";
