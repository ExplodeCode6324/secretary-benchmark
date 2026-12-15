export const core = "0cf1b6f703485298998689cb74fd36e6f7c4058a";
import { candidateOrder, type Expansion } from "./sizing.ts";
import {
  firstWindow,
  workPolicy,
  opportunityPolicy,
  pairPolicy,
  windowVersion,
} from "../../v3/pair.ts";

// A candidate is a measured S pin, never a caller-supplied window override.
// Append at most one newly sealed cold and its independently checked cause.
type ColdPin = {
  window: number;
  label: string;
  closed: string;
  configuration: string;
  report: string;
  expansion: Expansion | null;
};
const pins: ColdPin[] = [
  {
    window: firstWindow,
    label: "s125-p8-cold",
    closed: "a93ea41edc8097fe927299a27e6301ef24d30ff919ce558e963974402549b5f1",
    configuration:
      "f919e231360ed1b2ebc0824992dffa671f7f6d8772039e42be6d2f5d56192a10",
    report: "e646e45dae2f5ce4bf2abd2dd46856aaceccb51cb8108ecdc4a3e2617ad90d7f",
    expansion: null,
  },
];
export const selected = pins.at(-1)!;
export const candidates = candidateOrder(selected.expansion);
