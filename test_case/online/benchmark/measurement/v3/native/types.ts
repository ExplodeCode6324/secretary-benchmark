import type { Fixture } from "../../v2/contract.ts";
import type { SandboxLedger } from "../../v2/sandbox-ledger.ts";
import type { Observation, Delivery } from "../contract.ts";
import type { LifecycleFrame } from "../lifecycle/types.ts";
import type { Run, Capture, Position, WireCapture } from "../runtime/index.ts";
import type { RouteReceipt } from "../grading/routes.ts";
import type { Budget } from "./profile.ts";
export type Options = {
  root: string;
  run: Run;
  capture: Capture;
  position: () => Position;
  signal?: AbortSignal;
  fixtures?: Fixture[];
  trajectory?: import("../lifecycle/types.ts").Trajectory;
  recordOwnWrite?: ConstructorParameters<typeof SandboxLedger>[1];
};
export type Context = Options & { ledger: SandboxLedger; signal: AbortSignal };
export type Message = { id: string; text: string; role: "assistant" };
export type NativeState = {
  session: string;
  generation: number;
  storage: unknown;
  quiescent: boolean;
  readback: unknown;
  surfaces?: LifecycleFrame["surfaces"];
  signals?: LifecycleFrame["signals"];
  metrics?: LifecycleFrame["metrics"];
  transitions?: LifecycleFrame["transitions"];
};
export type Frame = Observation &
  LifecycleFrame &
  ReturnType<SandboxLedger["snapshotState"]> &
  NativeState & {
    status: "OBSERVED" | "UNRESOLVED";
    issues: string[];
    receipt?: RouteReceipt;
    messages: Message[];
    budget: Budget[];
    wire: WireCapture[];
  };
export interface Driver {
  boot(): Promise<void>;
  deliver(
    d: Delivery,
    text: string,
  ): Promise<{ messages: Message[]; ack: unknown }>;
  snapshot(wire: WireCapture[]): Promise<NativeState>;
  restart(): Promise<void>;
  stop(): Promise<unknown>;
}
export const now = () => new Date().toISOString();
