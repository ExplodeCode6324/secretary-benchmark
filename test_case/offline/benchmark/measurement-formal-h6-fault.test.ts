// No services or fixture domain. Exercise the endpoint policy and the offline
// verdict separately from the opt-in H6 CLI runs.
import assert from "node:assert/strict";
import test from "node:test";
import {
  defaultReply,
  inspectRequest,
} from "../../online/benchmark/measurement/v3/runtime/script.ts";
import { summaryFault, checkTiming } from "./measurement-formal-h6-fault.ts";

test("H6 fault changes one ordinary reply only and binds the correction to its segment", () => {
  const script = summaryFault();
  const request = (
    seq: number,
    system: string,
    error = false,
    source = "one",
  ) =>
    inspectRequest("secretary", seq, {
      messages: [
        { role: "system", content: system },
        {
          role: "user",
          content: JSON.stringify({
            source_chunk: source,
            chunk: 1,
            total: 2,
            previous_error: error ? "feedback" : null,
            candidate_byte_limit: error ? 3276 : 4096,
          }),
        },
      ],
    });
  const summary = "CONSCIOUSNESS: ordinary";
  const initial = request(1, summary);
  const bad = script.respond(initial, defaultReply(initial));
  assert.equal(
    Buffer.byteLength(JSON.stringify(JSON.parse(bad.text!).items)),
    4122,
  );
  const main = request(2, "main");
  assert.deepEqual(
    script.respond(main, defaultReply(main)),
    defaultReply(main),
  );
  assert.equal(script.successor, 0);
  const wrong = request(3, summary, true, "two");
  assert.throws(() => script.respond(wrong, defaultReply(wrong)));
  const retry = request(3, summary, true);
  assert.deepEqual(
    script.respond(retry, defaultReply(retry)),
    defaultReply(retry),
  );
  assert.throws(() => script.respond(retry, defaultReply(retry)));
  const next = request(4, "main");
  assert.deepEqual(
    script.respond(next, defaultReply(next)),
    defaultReply(next),
  );
  assert.deepEqual(
    [script.fault, script.feedback, script.successor],
    [1, 3, 4],
  );
});

test("H6 requires the unique native event and 250 ms spare even for a timely command", () => {
  const normal = {
    due: 1000,
    deadline: 10000,
    commandAt: 4900,
    workerAt: 5000,
    settleAt: 5100,
    nativeAt: 5750,
    starts: 1,
    rejected: {
      observation: 0,
      count: 0,
      state: 0,
      unresolved: 0,
      active: 0,
      backlog: 0,
      sent: 0,
      owner: 0,
      due: 0,
      early: 0,
      late: 0,
      expired: 0,
    },
  };
  checkTiming(normal, [5750], false);
  assert.throws(
    () => checkTiming({ ...normal, nativeAt: 5751 }, [5751], false),
    /H6_NATIVE_MARGIN/,
  );
  for (const starts of [[], [4900], [5000], [5750, 5750]])
    assert.throws(() => checkTiming(normal, starts, false));
  const late = {
    ...normal,
    workerAt: 6001,
    settleAt: null,
    nativeAt: null,
    starts: 0,
    rejected: { ...normal.rejected, late: 1 },
  };
  checkTiming(late, [], true);
  assert.throws(() => checkTiming({ ...late, workerAt: 6000 }, [], true));
  assert.throws(() => checkTiming({ ...late, deadline: 6001 }, [], true));
  assert.throws(() =>
    checkTiming(
      { ...late, rejected: { ...late.rejected, active: 1 } },
      [],
      true,
    ),
  );
  assert.throws(() => checkTiming({ ...late, settleAt: 6001 }, [], true));
});
