import { requireThat } from "../../../io.ts";
import type { Cursor } from "../contract.ts";

/** One active worker command. A clock tick, an idle poll and an unchanged
 * cursor are not progress. The model transport also enforces its own idle
 * deadline, so local activity cannot mask a silent upstream connection. */
export function watchProgress(
  idleMs: number,
  start: Cursor,
  probe: (signal: AbortSignal) => Promise<Cursor>,
  now = () => performance.now(),
) {
  requireThat(Number.isSafeInteger(idleMs) && idleMs > 0, "S_BAD_IDLE");
  const idle = new AbortController(),
    reads = new AbortController();
  const began = now();
  let last = began,
    cursor = start,
    changes = 0,
    events = 0,
    misses = 0,
    done = false;
  let expiry: NodeJS.Timeout, polling: NodeJS.Timeout;
  function expired() {
    if (done || idle.signal.aborted) return true;
    if (now() - last < idleMs) return false;
    idle.abort(Error("FORMAL_SECRETARY_IDLE"));
    reads.abort();
    return true;
  }
  function wake() {
    if (expired()) return;
    expiry = setTimeout(wake, Math.max(1, Math.ceil(idleMs - (now() - last))));
  }
  const interval = Math.max(1, Math.floor(idleMs / 3));
  async function poll() {
    if (expired()) return;
    if (now() - last >= interval) {
      try {
        const next = await probe(reads.signal);
        if (expired()) return;
        if (next.owner === cursor.owner && next.sequence > cursor.sequence) {
          changes++;
          cursor = next;
          last = now();
        }
      } catch {
        // Read-only probes grant no grace on failure. The normal diagnostics
        // audit still requires every transaction and the original owner.
        if (!done) misses++;
      }
    }
    if (!expired()) polling = setTimeout(poll, interval);
  }
  wake();
  polling = setTimeout(poll, interval);
  return {
    signal: idle.signal,
    wire() {
      if (expired()) return;
      last = now();
      events++;
    },
    finish() {
      done = true;
      clearTimeout(expiry);
      clearTimeout(polling);
      reads.abort();
      return {
        idleMs,
        elapsedMs: now() - began,
        lastProgressMs: last - began,
        wireEvents: events,
        cursorChanges: changes,
        pollFailures: misses,
        from: start.sequence,
        through: cursor.sequence,
        expired: idle.signal.aborted,
      };
    },
  };
}
