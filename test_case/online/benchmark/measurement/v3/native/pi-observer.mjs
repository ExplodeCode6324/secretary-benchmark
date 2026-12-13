import fs from "node:fs";
import { createHash } from "node:crypto";

// Read-only extension callbacks. Do not return a changed provider payload or compaction result.
export default function observe(pi) {
  function log(event, ctx, data) {
    const model = ctx.model;
    fs.appendFileSync(
      process.env.NATIVE_OBSERVATIONS,
      JSON.stringify({
        event,
        at: new Date().toISOString(),
        session: ctx.sessionManager.getSessionId(),
        model: model?.id,
        window: model?.contextWindow,
        output: model?.maxTokens,
        ...data,
      }) + "\n",
      { mode: 0o600 },
    );
  }
  pi.on("before_provider_request", (e, ctx) => {
    const branch = ctx.sessionManager.getBranch();
    const recent = branch.findLast((e) => e.type === "compaction");
    const from = recent
      ? branch.findIndex((e) => e.id === recent.firstKeptEntryId)
      : -1;
    const to = recent ? branch.indexOf(recent) : -1;
    const retained =
      from < 0
        ? null
        : branch
            .slice(from, to)
            .filter((e) => e.type === "message")
            .map((e) => e.message.role);
    log(e.type, ctx, {
      recent: recent
        ? { id: recent.id, summary: recent.summary, retained }
        : null,
      digest: createHash("sha256")
        .update(JSON.stringify(e.payload))
        .digest("hex"),
      usage: ctx.getContextUsage(),
    });
  });
  pi.on("session_before_compact", (e, ctx) => {
    const { settings, tokensBefore, firstKeptEntryId } = e.preparation;
    log(e.type, ctx, {
      reason: e.reason,
      settings,
      tokensBefore,
      firstKeptEntryId,
    });
  });
  // Pinned pi looks up the first matching summary string in the callback. Repeated
  // text is not unique, so bind to the most recent persisted branch entry.
  pi.on("session_compact", (e, ctx) =>
    log(e.type, ctx, {
      reason: e.reason,
      callbackId: e.compactionEntry.id,
      entry: ctx.sessionManager
        .getBranch()
        .findLast((row) => row.type === "compaction"),
    }),
  );
  pi.on("session_compact_failed", (e, ctx) =>
    log(e.type, ctx, { reason: e.reason }),
  );
}
