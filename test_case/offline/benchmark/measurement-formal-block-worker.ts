import { sha } from "../../online/benchmark/io.ts";
import type { initialBlock } from "../../online/benchmark/measurement/v3/secretary/native.ts";
const input = {
  inputId: "original",
  producer: "MASTER",
  request: "r",
  source: "d",
  sequence: 7,
  text: "fixture",
  channel: "messages:MASTER",
};
const state = "CAPACITY_BLOCKED",
  session = "a",
  digest = sha("position");
const iso = (ms: number) => new Date(ms).toISOString();
const owner = {
  session_id: session,
  source_start_sequence: 12,
  source_end_sequence: 31,
  revision: 5,
};
const job = {
  ...owner,
  id: "summary",
  mode: "WORKING_MEMORY",
  state: "FAILED",
  record_type: "CompactionJob",
  next_attempt_at: iso(301000),
  validation_errors: ["REPAIR"],
  source_event_ids: ["previous"],
  updated_at: iso(1000),
};
const cycle = {
  ...owner,
  record_type: "MaintenanceCycle",
  id: "maintenance",
  state: "PENDING",
  owner_type: "CompactionJob",
  owner_id: job.id,
  extraction_job_ids: [] as string[],
  required_source_keys: ["s"],
  next_attempt_at: job.next_attempt_at,
};
const delivery = (state: string) => ({
  id: input.inputId,
  session_id: session,
  producer: input.producer,
  revision: 3,
  state,
  loop_id: "original",
});
const feedback = {
  ...delivery("CLAIMED"),
  id: "feedback",
  producer: "SCHEDULER",
  loop_id: "feedback-loop",
};
function worker(handled = true) {
  const original = delivery(handled ? "HANDLED" : "CLAIMED");
  const rows: Record<string, unknown[]> = {
    Input: handled ? [original, feedback] : [original],
    CompactionJob: [job],
    MaintenanceCycle: [cycle],
    Operation: [],
    ModelCall: [],
    MemoryExtractionJob: [],
  };
  const app = {
    host: {
      sessionID: session,
      session: { state, consciousness_id: "memory" },
    },
    store: {
      epoch: 2,
      digest,
      sequence: 60,
      get: () => ({ covered_event_sequence: 12 }),
      all: (type: string) => rows[type],
      events: () => [
        {
          scope: { session_id: session },
          event_id: "block",
          sequence: 55,
          occurred_at: iso(1500),
        },
      ],
      read: () => ({
        sent: false,
        loop_id: handled ? "feedback-loop" : "original",
        purpose: "MAIN",
        request_budget: { role: "main" },
      }),
      find: () => original,
    },
  } as unknown as Parameters<typeof initialBlock>[0];
  return { app, rows };
}
export { input, state, session, digest, iso, job, cycle, worker };
