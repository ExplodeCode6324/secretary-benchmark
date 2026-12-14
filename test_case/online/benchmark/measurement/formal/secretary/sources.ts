/** Read-only supplement for text-only, completed maintenance. The original
 * lifecycle and diagnostic slices stay unchanged. Never use later evidence to
 * decide an earlier cut, or infer a source from a processed count. Only
 * a single closed host run is accepted. In-run Core restarts are allowed. */
import { isDeepStrictEqual as equal } from "node:util";
import { join } from "node:path";
import {
  read,
  repository,
  requireThat as check,
  deploymentGuard,
  sha,
} from "../../../io.ts";
import { verifyFormal, formalRoot } from "../journal.ts";
import { mapRoute } from "../../v3/grading/routes.ts";
import { cycleStatus } from "../../v3/lifecycle/maintenance.ts";

type Row = Record<string, any>;
const sole = (rows: Row[], reason: string) => {
  check(rows.length === 1, reason);
  return rows[0];
};
const stable = (key: string) => {
  const h = sha(key);
  return (
    h.slice(0, 8) +
    "-" +
    h.slice(8, 12) +
    "-4" +
    h.slice(13, 16) +
    "-8" +
    h.slice(17, 20) +
    "-" +
    h.slice(20, 32)
  );
};
const view = (r: Row) => ({
  content_version: r.sha256,
  bytes: String(r.bytes),
  media_type: r.media_type,
});

export function fullCutSources(run: string, digest: string) {
  check(
    process.env.BENCHMARK_DISABLE_TARGET === "1" &&
      process.env.BENCHMARK_DISABLE_JUDGE === "1" &&
      /^[0-9a-f]{64}$/.test(digest),
    "SOURCE_OFFLINE",
  );
  const v = verifyFormal(formalRoot(run), digest);
  const spec = v.frozen.spec;
  const rows = (source: string, step?: number) =>
    v.refs.flatMap((r) =>
      r.source === source &&
      (step === undefined || step === r.sequence) &&
      "value" in r.content
        ? [v.json(r.content.value) as Row]
        : [],
    );
  const stop = sole(rows("secretary.stopped"), "SOURCE_STOP");
  const done = sole(rows("secretary.termination"), "SOURCE_TERM");
  check(
    spec.plan.arm === "secretary" &&
      v.state === "FINISHED" &&
      v.seal.result === "COMPLETE" &&
      !v.owners.size &&
      done.confirmed &&
      done.graceful &&
      !done.quarantined &&
      done.owner === stop.owner &&
      done.generation === stop.generation,
    "SOURCE_ACTIVE",
  );
  const domain = spec.bindings.domain;
  check(/^[a-f0-9]{64}$/.test(domain), "SOURCE_DOMAIN");
  const dir = join(
    repository,
    ".local/benchmark/secretary-formal",
    domain,
    "home/core",
  );
  deploymentGuard(repository, dir);
  const raw = (ref: Row) => {
    check(
      /^[a-f0-9]{64}$/.test(ref.sha256) && ref.path === "objects/" + ref.sha256,
      "SOURCE_PATH",
    );
    const data = read(join(dir, ref.path));
    check(
      data.length === ref.bytes && sha(data) === ref.sha256,
      "SOURCE_BYTES",
    );
    return data;
  };
  const object = (ref: Row): Row => JSON.parse(raw(ref).toString());
  let prior = "0".repeat(64);
  const journal = read(join(dir, "journal.jsonl"))
    .toString()
    .trimEnd()
    .split("\n")
    .map((line, i) => {
      const wrapper = JSON.parse(line),
        bytes = Buffer.from(wrapper.payload_b64, "base64"),
        tx = JSON.parse(bytes.toString()) as Row;
      check(
        sha(bytes) === wrapper.sha256 &&
          tx.previous_digest === prior &&
          tx.sequence === i + 1,
        "SOURCE_CHAIN",
      );
      prior = wrapper.sha256;
      return { ...tx, digest: prior } as Row;
    });
  const life = sole(rows("secretary.lifecycle"), "SOURCE_LIFECYCLE");
  return life.cuts.map((cut: Row) => {
    const cp = v.checkpoints.filter(
      (c) => c.sequence === cut.sequence && c.dispatch === "COMPLETED",
    );
    check(cp.length === 1, "SOURCE_CHECKPOINT");
    const frame = v.json(cp[0].state) as Row;
    const { cursor, identity, core } = frame.snapshot;
    const session = identity.session_id;
    check(
      frame.sequence === cut.sequence &&
        equal(cp[0].watermark, { value: cursor }) &&
        identity.data_domain_id === stop.owner &&
        cursor.owner === stop.owner &&
        session === stop.session &&
        journal[cursor.sequence - 1]?.digest === cursor.digest,
      "SOURCE_WATERMARK",
    );
    const at = journal.slice(0, cursor.sequence);
    const events: Row[] = at.flatMap((t) =>
      t.log_records
        .filter((e: Row) => e.scope.session_id === session)
        .map((e: Row) => ({ ...e, transaction: t.sequence })),
    );
    const byType = (kind: string) =>
      events
        .filter((e) => e.event_type === kind)
        .map((e) => ({ e, p: object(e.payload) }));
    const accepted = byType("input.accepted"),
      handled = byType("input.handled"),
      messages = byType("main.message");
    const witnesses = new Map<string, Row>();
    const cycles: Row[] = core.maintenance.flatMap((p: Row) => p.cycles);
    check(
      new Set(cycles.map((c) => c.id)).size === cycles.length,
      "SOURCE_DUPLICATE_CYCLE",
    );
    let truncated = 0;
    for (const c of cycles) {
      const k = c.proof.completion_journal_sequence;
      check(k > 0 && k <= cursor.sequence, "SOURCE_PROOF_TIME");
      const mutation = sole(
        at[k - 1].mutations.filter(
          (m: Row) =>
            m.object_type === "MaintenanceCycle" && m.object_id === c.id,
        ),
        "SOURCE_MUTATION",
      );
      const cycle = object(mutation.snapshot);
      check(
        cycle.record_type === "MaintenanceCycle" &&
          cycle.session_id === session &&
          cycle.id === c.id &&
          cycle.state === "COMPLETE" &&
          cycle.revision === c.revision &&
          cycle.completion_journal_sequence === k &&
          equal(c.proof.reference, view(cycle.proof_ref)) &&
          equal(c.sources.manifest, view(cycle.source_manifest_ref)),
        "SOURCE_ANCHOR",
      );
      const proof = object(cycle.proof_ref),
        manifest = object(cycle.source_manifest_ref),
        owner = object(proof.owner_ref);
      check(
        proof.version === 1 &&
          proof.cycle_id === c.id &&
          proof.session_id === session &&
          proof.journal_sequence === k &&
          equal(proof.manifest_ref, cycle.source_manifest_ref) &&
          equal(proof.dispositions_ref, cycle.dispositions_ref) &&
          !proof.withdrawn_source_ids.length &&
          !cycle.withdrawn_source_ids.length,
        "SOURCE_PROOF",
      );
      raw(proof.dispositions_ref);
      check(
        manifest.version === 1 &&
          manifest.session_id === session &&
          manifest.owner_type === cycle.owner_type &&
          manifest.owner_id === cycle.owner_id &&
          c.id ===
            stable("maintenance-cycle-v1:" + sha(JSON.stringify(manifest))),
        "SOURCE_MANIFEST",
      );
      check(
        owner.record_type === "CompactionJob" &&
          owner.session_id === session &&
          owner.mode === "WORKING_MEMORY" &&
          owner.state === "COMMITTED" &&
          owner.id === cycle.owner_id &&
          c.owner.id === owner.id &&
          c.owner.revision === owner.revision &&
          cycle.summary_state === "COMMITTED",
        "SOURCE_OWNER",
      );
      // Source boundaries count events. Completion and cursors count transactions.
      const endEvent = sole(
        events.filter((e) => e.sequence === manifest.end),
        "SOURCE_END_EVENT",
      );
      check(
        [owner, cycle].every(
          (x) =>
            x.source_start_sequence === manifest.start &&
            x.source_end_sequence === manifest.end,
        ) &&
          manifest.start === c.source_boundary.start_sequence &&
          manifest.end === c.source_boundary.end_sequence &&
          manifest.start < manifest.end &&
          endEvent.transaction < k,
        "SOURCE_RANGE",
      );
      const ids = manifest.sources.map((s: Row) => s.id);
      check(
        equal(ids, owner.source_event_ids) &&
          equal(ids, owner.covered_event_ids) &&
          new Set(ids).size === ids.length,
        "SOURCE_COVERED",
      );
      const entries = manifest.extraction_messages as Row[];
      const keys = entries.map((m) =>
        sha(JSON.stringify({ id: m.id, text: m.text, role: m.role ?? null })),
      );
      const jobs: Row[] = proof.extraction_refs.map(object);
      check(
        equal(
          jobs.map((j) => j.id),
          cycle.extraction_job_ids,
        ) &&
          equal(
            jobs.map((j) => j.id),
            c.extraction_jobs.map((j: Row) => j.id),
          ) &&
          jobs.every(
            (j) =>
              j.record_type === "MemoryExtractionJob" &&
              j.session_id === session &&
              j.owner_id === owner.id &&
              j.state === "SUCCEEDED" &&
              j.merged === true &&
              !j.merge_error,
          ),
        "SOURCE_EXTRACTIONS",
      );
      const complete = jobs.flatMap((j) => j.source_keys);
      check(
        equal(
          jobs.flatMap((j) => j.source_event_ids),
          entries.map((m) => m.id),
        ) &&
          equal(keys, cycle.required_source_keys) &&
          equal(keys, complete) &&
          equal(
            keys,
            manifest.sources.flatMap((s: Row) =>
              s.extraction_key ? [s.extraction_key] : [],
            ),
          ),
        "SOURCE_KEYS",
      );
      const items = manifest.sources.map((s: Row) => {
        const { e, p } = sole(
          messages.filter((m) => m.e.event_id === s.id),
          "SOURCE_EVENT",
        );
        check(
          e.sequence > manifest.start &&
            e.sequence <= manifest.end &&
            e.transaction <= endEvent.transaction &&
            equal(e.payload, s.message_ref),
          "SOURCE_EVENT_REF",
        );
        const copy = { ...p };
        delete copy.secretary_input;
        if (copy.role === "assistant") delete copy.display_call_id;
        check(
          !p.secretary_input || p.secretary_input.version === 1,
          "SOURCE_INPUT_VERSION",
        );
        check(sha(JSON.stringify(copy)) === s.identity_hash, "SOURCE_IDENTITY");
        if (s.extraction_key) {
          const m = sole(
            entries.filter((m) => m.id === s.id),
            "SOURCE_ITEM",
          );
          const text =
            typeof p.content === "string"
              ? p.content
              : p.content
                  .filter((t: Row) => t.type === "text")
                  .map((t: Row) => t.text)
                  .join("\n");
          check(
            m.text === text &&
              m.role === p.role &&
              keys[entries.indexOf(m)] === s.extraction_key,
            "SOURCE_QUOTE",
          );
        }
        check(!witnesses.has(s.id), "SOURCE_DUPLICATE");
        witnesses.set(s.id, {
          cycle: c.id,
          owner: owner.id,
          end: manifest.end,
          transaction: endEvent.transaction,
          extraction: s.extraction_key,
          proof: c.proof.reference.content_version,
        });
        return {
          id: s.id,
          identity_hash: s.identity_hash,
          extraction_key: s.extraction_key,
          withdrawn: false,
          message: view(s.message_ref),
        };
      });
      const x = c.keys;
      check(
        c.sources.total === items.length &&
          equal(items.slice(0, c.sources.items.length), c.sources.items) &&
          c.sources.truncated === items.length > c.sources.items.length &&
          keys.length === x.required_total &&
          complete.length === x.completed_total &&
          equal(keys.slice(0, x.required.length), x.required) &&
          equal(complete.slice(0, x.completed.length), x.completed) &&
          x.truncated ===
            (keys.length > x.required.length ||
              complete.length > x.completed.length),
        "SOURCE_DIAGNOSTIC",
      );
      if (c.sources.truncated || x.truncated) truncated++;
      check(
        cycleStatus({
          ...c,
          sources: { ...c.sources, items, truncated: false },
          keys: { ...x, required: keys, completed: complete, truncated: false },
        } as Parameters<typeof cycleStatus>[0]) === "COMPLETE",
        "SOURCE_CYCLE",
      );
    }
    const covered = cut.sources.map((s: Row) => {
      const { delivery, input } = sole(
        rows("secretary.delivery", s.delivered),
        "SOURCE_DELIVERY",
      );
      const route = sole(rows("formal.route", s.delivered), "SOURCE_ROUTE");
      const expected = mapRoute("secretary", delivery);
      check(
        input.source === s.source &&
          input.source === delivery.id &&
          input.inputId === s.input &&
          input.sequence === delivery.sequence &&
          s.delivered < cut.sequence &&
          expected.text === input.text &&
          expected.channel === input.channel &&
          expected.producer === input.producer,
        "SOURCE_INPUT",
      );
      const receipt = sole(
        rows("capture.receipt", s.delivered).filter(
          (r) => r.role === "main" && "wire-" + r.seq === route.wireId,
        ),
        "SOURCE_RECEIPT",
      );
      check(
        route.status === "BOUND" &&
          route.delivery === s.source &&
          route.request === receipt.request.content.value.sha256 &&
          receipt.request.sequence === s.delivered,
        "SOURCE_BOUND",
      );
      const a = sole(
        accepted.filter((i) => i.p.id === input.inputId),
        "SOURCE_ACCEPTED",
      );
      const h = sole(
        handled.filter((i) => i.p.inputs.includes(input.inputId)),
        "SOURCE_HANDLED",
      );
      const m = sole(
        messages.filter((i) => i.p.secretary_input?.input_id === input.inputId),
        "SOURCE_MESSAGE",
      );
      const i = a.p,
        tag = m.p.secretary_input;
      check(
        i.record_type === "Input" &&
          i.state === "ACCEPTED" &&
          i.session_id === session &&
          i.dedupe_key === input.request &&
          i.producer === input.producer &&
          raw(i.payload).equals(Buffer.from(input.text)) &&
          !i.attachments?.length,
        "SOURCE_ACCEPT",
      );
      check(
        tag.session_id === session &&
          tag.content_sha256 === sha(input.text) &&
          m.p.role === "user" &&
          m.p.content === input.text &&
          m.e.event_id === stable("main.input.message:" + input.inputId) &&
          (!s.event || s.event === m.e.event_id) &&
          a.e.sequence <= m.e.sequence &&
          m.e.sequence <= h.e.sequence &&
          h.p.inputs.filter((id: string) => id === input.inputId).length === 1,
        "SOURCE_HANDLE",
      );
      const witness = witnesses.get(m.e.event_id);
      check(
        witness &&
          (!s.cycle || s.cycle === witness.cycle) &&
          h.e.sequence <= witness.end &&
          h.e.transaction <= witness.transaction,
        "SOURCE_WITNESS",
      );
      return { source: s.source, input: i.id, event: m.e.event_id, ...witness };
    });
    const total = covered.length;
    check(
      total &&
        ["source", "input", "event"].every(
          (key) => new Set(covered.map((r: Row) => r[key])).size === total,
        ) &&
        covered.every((r: Row) => r.end <= covered.at(-1).end),
      "SOURCE_FINAL",
    );
    return {
      step: cut.sequence,
      watermark: cursor.sequence,
      cycles: cycles.length,
      truncated,
      original: cut.covered,
      total,
      covered: covered.length,
      withExtractionKey: covered.filter((r: Row) => r.extraction).length,
      upper: covered.at(-1).end,
      upperTransaction: covered.at(-1).transaction,
      proof: sha(JSON.stringify(covered)),
    };
  });
}
