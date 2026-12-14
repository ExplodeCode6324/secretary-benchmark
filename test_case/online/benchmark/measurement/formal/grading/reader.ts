import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { isDeepStrictEqual as same } from "node:util";
import { mkdir, repository, requireThat as check, sha } from "../../../io.ts";
import { go } from "../contract.ts";
import type { FormalRun } from "../run.ts";
import { sendFormal } from "../transport.ts";
import {
  checkWire,
  inspectReader,
  reader,
  type JudgeProfile,
  type ReaderPaths,
} from "./profile.ts";
import { serviceMetadata } from "./wire.ts";

export type ReaderOptions = { paths?: ReaderPaths; signal?: AbortSignal };
/** One native turn. No v2 network, key, retry or grade-store entry point. */
export async function turn(
  run: FormalRun,
  profile: JudgeProfile,
  query: string,
  options: ReaderOptions,
  ledger: { sessions: Set<string>; ids: Set<string> },
) {
  const { signal, paths } = options;
  const identity = profile.identity;
  const { route, idleMs } = run.spec;
  const send = async (raw: string, session: string, userAgent: string) => {
    check(!ledger.sessions.has(sha(session)), "FORMAL_REUSED_READER_SESSION");
    const reply = await sendFormal(run, {
      raw,
      query,
      session,
      userAgent,
      signal,
      assertWire: (v) => checkWire(profile, query, v),
    });
    const sse = reply.raw.toString();
    const parsed = serviceMetadata(sse, true, profile.returnedVersion);
    for (const id of parsed.ids) {
      check(!ledger.ids.has(id), "FORMAL_REPLY_REPLAY");
      ledger.ids.add(id);
    }
    return {
      sse,
      text: parsed.text,
      session: sha(session),
      userAgent: sha(userAgent),
      wire: sha(raw),
    };
  };
  if (route.kind === "fixture") {
    check(!paths, "FORMAL_FIXTURE_READER");
    const response = await send(
      JSON.stringify({
        ...profile.defaults,
        messages: [{ role: "user", content: query }],
      }),
      randomUUID(),
      "Hermes/fixture",
    );
    return {
      raw: response.text,
      wire: response.wire,
      session: response.session,
      userAgent: response.userAgent,
      identity,
    };
  }
  check(paths && same(inspectReader(paths), identity), "FORMAL_READER_RUNTIME");
  signal?.throwIfAborted();
  const base = path.join(repository, ".local/benchmark/formal-reader");
  mkdir(base);
  const home = fs.mkdtempSync(path.join(base, "isolated-"));
  const release = run.own("reader-" + path.basename(home));
  try {
    const proc = spawn(paths.python, ["-I", "-B", reader], {
      cwd: home,
      env: {
        HOME: home,
        HERMES_HOME: home,
        HERMES_SAFE_MODE: "1",
        HERMES_IGNORE_RULES: "1",
        HERMES_IGNORE_USER_CONFIG: "1",
        HERMES_DISABLE_PLUGINS: "1",
        HERMES_DISABLE_MCP: "1",
        HERMES_STREAM_RETRIES: "0",
        HERMES_DISABLE_LAZY_INSTALLS: "1",
        PYTHONDONTWRITEBYTECODE: "1",
        PATH: "/usr/bin:/bin:/opt/homebrew/bin",
        LANG: "en_US.UTF-8",
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: "/dev/null",
      },
      stdio: ["pipe", "pipe", "ignore"],
    });
    const closed = new Promise<number | null>((resolve, reject) => {
      proc.once("error", reject);
      proc.once("close", resolve);
    });
    void closed.catch(() => {});
    const kill = () => {
      proc.kill("SIGKILL");
    };
    proc.stdin.on("error", kill);
    signal?.addEventListener("abort", kill, { once: true });
    let timer = setTimeout(kill, idleMs);
    let sent: Awaited<ReturnType<typeof send>> | undefined,
      result: string | undefined;
    try {
      proc.stdin.write(
        JSON.stringify({
          hermes: paths.hermes,
          revision: identity.revision,
          provider: go.provider,
          model: go.model,
          endpoint: go.endpoint,
          base_url: go.endpoint.slice(0, -"/chat/completions".length),
          query,
        }) + "\n",
      );
      for await (const line of createInterface({ input: proc.stdout })) {
        const e = JSON.parse(line);
        if (e.type === "wire") {
          check(
            !sent && typeof e.body === "string" && sha(e.body) === e.sha256,
            "FORMAL_READER_BODY",
          );
          clearTimeout(timer);
          sent = await send(e.body, e.session, e.userAgent);
          timer = setTimeout(kill, idleMs);
          proc.stdin.end(JSON.stringify({ sse: sent.sse }) + "\n");
        } else {
          check(
            e.type === "result" &&
              sent &&
              result === undefined &&
              e.wire === sent.wire &&
              sha(e.session) === sent.session &&
              e.release === identity.revision &&
              same(e.runtime, identity.runtime) &&
              typeof e.raw === "string" &&
              e.raw.trim() === sent.text.trim(),
            "FORMAL_READER_RESULT",
          );
          result = e.raw;
        }
      }
      check(
        (await closed) === 0 && sent && result !== undefined,
        "FORMAL_READER_INCOMPLETE",
      );
      return {
        raw: result,
        wire: sent.wire,
        session: sent.session,
        userAgent: sent.userAgent,
        identity,
      };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", kill);
      kill();
      await closed.catch(() => {});
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    release();
  }
}
