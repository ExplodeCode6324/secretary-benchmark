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

const file=(name:string)=>path.join(area,name+".json");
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
  untouched(dir, id);
  pin(area, name, reservation(dir, schedule, id, origin));
}
