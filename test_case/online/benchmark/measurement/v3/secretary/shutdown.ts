import { sha } from "../../../io.ts";

type Worker = {
  pid?: number;
  interrupted: boolean;
  call: (
    command: string,
    data: unknown,
    limit: AbortSignal,
  ) => Promise<unknown>;
  close: () => Promise<{ forced: boolean }>;
};

// A missing RPC acknowledgement is not evidence that the process survived.
// Conversely, an acknowledgement never substitutes for group exit.
export async function closeWorker(worker?: Worker) {
  if (!worker) return { state: "ABSENT" as const, graceful: true };
  let acknowledged = false;
  const errors: string[] = [];
  if (!worker.interrupted) {
    try {
      acknowledged =
        (await worker.call("stop", {}, AbortSignal.timeout(15000))) === true;
    } catch (error) {
      errors.push(sha(String(error)));
    }
  }
  try {
    const { forced } = await worker.close();
    return {
      state: "STOPPED" as const,
      group: worker.pid,
      acknowledged,
      forced,
      graceful: acknowledged && !forced,
      errors,
    };
  } catch (error) {
    errors.push(sha(String(error)));
    return {
      state: "UNCONFIRMED" as const,
      group: worker.pid,
      acknowledged,
      graceful: false,
      errors,
    };
  }
}
export async function stopDomain(
  worker: Worker | undefined,
  bridge: (() => Promise<void>) | undefined,
  database: (() => Promise<void>) | undefined,
) {
  const process = await closeWorker(worker);
  async function close(stop?: () => Promise<void>) {
    if (!stop) return { state: "ABSENT" as const };
    try {
      await stop();
      return { state: "STOPPED" as const };
    } catch (error) {
      return { state: "UNCONFIRMED" as const, error: sha(String(error)) };
    }
  }
  const tools = await close(bridge);
  const pg = await close(database);
  const confirmed = [process, tools, pg].every(
    (x) => x.state !== "UNCONFIRMED",
  );
  return {
    process,
    tools,
    pg,
    confirmed,
    graceful: confirmed && process.graceful,
  };
}
