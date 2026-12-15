/** Immutable names under the host lease. A crash before H2 publication is a
 * stranded reservation, never permission for the next process to try again. */
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual as equal } from "node:util";
import { requireThat as check } from "../../../io.ts";
import { formalDigest } from "../contract.ts";
import { formalRoot, replay } from "../journal.ts";
import type { Schedule } from "../schedule/index.ts";
import { area, folder, pin, privateJSON } from "./store.ts";

export const diagnostic = "issue8-diagnostic-v1";
type Channel = "strict" | typeof diagnostic;
type Link = {
  parent: string;
  child: string;
  channel: Channel;
  binding: string;
};
const file = (name: string) => path.join(area, name + ".json");
const edge = (parent: string) => "next-" + formalDigest({ parent });
export function successor(parent: string) {
  folder(parent);
  const name = edge(parent);
  if (!fs.existsSync(file(name))) return null;
  const row = privateJSON<Link>(file(name));
  check(row.parent === parent, "FORMAL_SUCCESSOR_PARENT");
  return row;
}
export function link(
  parent: string,
  child: string,
  channel: Channel,
  value: unknown,
  issue = false,
) {
  folder(parent);
  folder(child);
  const row: Link = { parent, child, channel, binding: formalDigest(value) };
  check(parent !== child, "FORMAL_SUCCESSOR_CYCLE");
  if (issue) {
    check(!successor(parent), "FORMAL_SUCCESSOR_EXISTS");
    pin(area, edge(parent), row);
  }
  check(equal(successor(parent), row), "FORMAL_SUCCESSOR_DRIFT");
}
export function openBatch(batch: string) {
  check(!successor(batch), "FORMAL_HANDOFF_FINAL");
}
const slot = (run: string) => "slot-" + formalDigest({ run });
export function untouched(dir: string, id: string) {
  untouchedSuffix(dir, [id]);
}
// Snapshot under the single host lease. Directory entries include even
// dangling links or interrupted publications that existsSync would miss.
export function untouchedSuffix(dir: string, ids: string[]) {
  if (!ids.length) return;
  const base = path.dirname(formalRoot(ids[0]));
  const ledger = new Set(fs.readdirSync(area));
  const domains = new Set(fs.existsSync(base) ? fs.readdirSync(base) : []);
  const pins = fs.readdirSync(dir);
  for (const id of ids) {
    check(
      !ledger.has(slot(id) + ".json") &&
        !domains.has(id) &&
        !pins.some((n) => n.startsWith(id + "-")),
      "FORMAL_ALREADY_ATTEMPTED",
    );
  }
}
function reservation(
  dir: string,
  schedule: Schedule,
  id: string,
  origin: string,
) {
  const spec = schedule.select(id).spec;
  return {
    controller: path.basename(dir),
    origin,
    run: id,
    position: schedule.manifest.runs.findIndex((r) => r.run === id),
    schedule: schedule.schedule,
    domain: spec.bindings.domain,
    spec: formalDigest(spec),
  };
}
export function registered(
  dir: string,
  schedule: Schedule,
  id: string,
  origin = id,
) {
  const value = reservation(dir, schedule, id, origin);
  check(equal(privateJSON(file(slot(origin))), value), "FORMAL_SLOT_CONFLICT");
}
export function reserve(
  dir: string,
  schedule: Schedule,
  id: string,
  origin = id,
) {
  const name = slot(origin);
  if (fs.existsSync(file(name))) {
    registered(dir, schedule, id, origin);
    check(
      fs.existsSync(formalRoot(id)) &&
        fs.existsSync(path.join(dir, id + "-freeze.json")),
      "FORMAL_DANGLING_SLOT",
    );
    const h = replay(formalRoot(id));
    check(
      (h.state === "PAUSED" &&
        !h.failure &&
        !h.pending &&
        !h.owners.size &&
        [...h.wire.values()].every((w) => w.status === "COMPLETED")) ||
        (["FINISHED", "FAILED"].includes(h.state) &&
          fs.existsSync(path.join(dir, id + "-seal.json"))),
      "FORMAL_SLOT_UNCERTAIN",
    );
    return;
  }
  untouched(dir, id);
  pin(area, name, reservation(dir, schedule, id, origin));
}
