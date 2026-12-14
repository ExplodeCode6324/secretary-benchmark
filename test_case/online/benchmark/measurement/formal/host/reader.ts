/** Discover actual wire defaults through one isolated, offline Hermes turn.
 * Supplying both lines up front gives the embedded reader no network channel. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual as equal } from "node:util";
import {
  lease,
  mkdir,
  repository,
  requireThat as check,
  sha,
} from "../../../io.ts";
import { go } from "../contract.ts";
import {
  checkWire,
  inspectReader,
  profileFor,
  reader,
  type ReaderPaths,
  type JudgeProfile,
} from "../grading/profile.ts";
import { area, disabled, fields, privateJSON } from "./store.ts";
import { parseObject } from "../wire.ts";

export function discover(file: string) {
  disabled();
  return lease(area, async () => {
    const {
      judge: { paths },
    } = privateJSON<{ judge: { paths: ReaderPaths } }>(file);
    fields(paths, ["hermes", "python"]);
    const identity = inspectReader(paths);
    const base = path.join(repository, ".local/benchmark/formal-reader");
    mkdir(base);
    const home = fs.mkdtempSync(path.join(base, "discovery-"));
    const query = "Return OK.";
    const event = {
      id: "offline",
      model: go.model,
      object: "chat.completion.chunk",
      created: 1,
      choices: [
        {
          index: 0,
          delta: { role: "assistant", content: "OK" },
          finish_reason: "stop",
        },
      ],
    };
    const sse = "data: " + JSON.stringify(event) + "\n\ndata: [DONE]\n\n";
    try {
      const input =
        JSON.stringify({
          hermes: paths.hermes,
          revision: identity.revision,
          provider: go.provider,
          model: go.model,
          endpoint: go.endpoint,
          base_url: go.endpoint.slice(0, -"/chat/completions".length),
          query,
        }) +
        "\n" +
        JSON.stringify({ sse }) +
        "\n";
      // Keep the OS lease helper outside the reader sandbox. macOS blocks
      // /bin/ps in a sandbox, but the controller must verify the flock holder.
      const [program, ...args] =
        process.platform === "darwin"
          ? [
              "/usr/bin/sandbox-exec",
              "-p",
              "(version 1) (allow default) (deny network*)",
              paths.python,
            ]
          : [paths.python];
      const events = execFileSync(program, [...args, "-I", "-B", reader], {
        input,
        cwd: home,
        timeout: 120000,
        encoding: "utf8",
        stdio: "pipe",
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
      })
        .trim()
        .split("\n")
        .map((s) => JSON.parse(s));
      const [wire, result] = events;
      check(
        events.length === 2 &&
          wire.type === "wire" &&
          result.type === "result" &&
          result.release === identity.revision &&
          equal(result.runtime, identity.runtime) &&
          wire.session &&
          wire.session === result.session &&
          wire.sha256 === sha(wire.body) &&
          result.wire === wire.sha256 &&
          result.raw.trim() === "OK",
        "FORMAL_OFFLINE_READER",
      );
      const { messages, ...defaults } = parseObject(wire.body);
      const profile = profileFor(
        identity,
        defaults as JudgeProfile["defaults"],
        "UNKNOWN",
      );
      checkWire(profile, query, wire.body);
      return { status: "READER_ONLY", identity, defaults };
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
}
