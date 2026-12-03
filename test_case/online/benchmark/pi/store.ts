import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { sha } from "../io.ts";

export interface CuratedFileSnapshot {
  relativePath: string;
  bytes: number;
  sha256: string;
  content: string;
}

export interface SessionFileSnapshot {
  relativePath: string;
  bytes: number;
  sha256: string;
}

export interface SqliteStoreSnapshot {
  exists: boolean;
  walExists: boolean;
  walBytes: number;
  sessions: Array<{
    id: string;
    cwd: string | null;
    project: string | null;
    message_count: number;
  }>;
  sessionFiles: Array<{
    path: string;
    session_id: string | null;
    size: number | null;
  }>;
  messageCount: number;
  memories: Array<{
    id: number;
    target: string;
    project: string | null;
    category: string | null;
    content: string;
  }>;
  ftsMemoryCount: number;
  ftsMessageCount: number;
  readError: string | null;
}

export interface PiStoreSnapshot {
  at: string;
  agentDir: string;
  curatedFiles: CuratedFileSnapshot[];
  sessionFiles: SessionFileSnapshot[];
  sqlite: SqliteStoreSnapshot;
  /** Deterministic digest over all curated markdown files + SQLite memories rows. */
  curatedDigest: string;
  /** Deterministic digest over sessions.db indexed sessions + messages. */
  indexDigest: string;
}

function collectCuratedFiles(agentDir: string): CuratedFileSnapshot[] {
  const results: CuratedFileSnapshot[] = [];
  const hermesDir = path.join(agentDir, "pi-hermes-memory");
  for (const name of ["MEMORY.md", "USER.md", "failures.md", "STANDING.md"]) {
    const file = path.join(hermesDir, name);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) continue;
    const raw = fs.readFileSync(file);
    results.push({
      relativePath: `pi-hermes-memory/${name}`,
      bytes: raw.length,
      sha256: sha(raw),
      content: raw.toString("utf8"),
    });
  }

  const projectsDir = path.join(agentDir, "projects-memory");
  if (fs.existsSync(projectsDir) && fs.statSync(projectsDir).isDirectory()) {
    for (const proj of fs.readdirSync(projectsDir).sort()) {
      const pDir = path.join(projectsDir, proj);
      if (!fs.statSync(pDir).isDirectory()) continue;
      for (const name of ["MEMORY.md", "failures.md"]) {
        const file = path.join(pDir, name);
        if (!fs.existsSync(file) || !fs.statSync(file).isFile()) continue;
        const raw = fs.readFileSync(file);
        results.push({
          relativePath: `projects-memory/${proj}/${name}`,
          bytes: raw.length,
          sha256: sha(raw),
          content: raw.toString("utf8"),
        });
      }
    }
  }
  return results;
}

function collectSessionFiles(agentDir: string): SessionFileSnapshot[] {
  const sessionsDir = path.join(agentDir, "sessions");
  if (!fs.existsSync(sessionsDir) || !fs.statSync(sessionsDir).isDirectory()) return [];
  const results: SessionFileSnapshot[] = [];
  function walk(dir: string) {
    for (const name of fs.readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      const st = fs.lstatSync(full);
      if (st.isDirectory()) walk(full);
      else if (st.isFile() && name.endsWith(".jsonl")) {
        const raw = fs.readFileSync(full);
        results.push({
          relativePath: path.relative(agentDir, full).split(path.sep).join("/"),
          bytes: raw.length,
          sha256: sha(raw),
        });
      }
    }
  }
  walk(sessionsDir);
  return results;
}

function readSqliteSnapshot(agentDir: string, runtimeDir: string): SqliteStoreSnapshot {
  const dbPath = path.join(agentDir, "pi-hermes-memory", "sessions.db");
  const walPath = `${dbPath}-wal`;
  const walExists = fs.existsSync(walPath);
  const walBytes = walExists ? fs.statSync(walPath).size : 0;

  if (!fs.existsSync(dbPath)) {
    return {
      exists: false,
      walExists,
      walBytes,
      sessions: [],
      sessionFiles: [],
      messageCount: 0,
      memories: [],
      ftsMemoryCount: 0,
      ftsMessageCount: 0,
      readError: null,
    };
  }

  const fromFile = path.join(runtimeDir, "node_modules/pi-hermes-memory/src/store/db.ts");
  const script = [
    'const { createRequire } = require("node:module");',
    "const req = createRequire(process.argv[1]);",
    'const Database = req("better-sqlite3");',
    "const db = new Database(process.argv[2], { readonly: true, fileMustExist: true, timeout: 2000 });",
    "try {",
    '  const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type IN (\'table\',\'view\')").all().map((r) => r.name));',
    '  const sessions = tables.has("sessions") ? db.prepare("SELECT id, cwd, project, message_count FROM sessions ORDER BY id").all() : [];',
    '  const sessionFiles = tables.has("session_files") ? db.prepare("SELECT path, session_id, size FROM session_files ORDER BY path").all() : [];',
    '  const messageCount = tables.has("messages") ? db.prepare("SELECT COUNT(*) AS c FROM messages").get().c : 0;',
    '  const memories = tables.has("memories") ? db.prepare("SELECT id, target, project, category, content FROM memories ORDER BY id").all() : [];',
    '  const ftsMemoryCount = tables.has("memory_fts") ? db.prepare("SELECT COUNT(*) AS c FROM memory_fts").get().c : 0;',
    '  const ftsMessageCount = tables.has("message_fts") ? db.prepare("SELECT COUNT(*) AS c FROM message_fts").get().c : 0;',
    "  process.stdout.write(JSON.stringify({ sessions, sessionFiles, messageCount, memories, ftsMemoryCount, ftsMessageCount }));",
    "} finally {",
    "  db.close();",
    "}",
  ].join("\n");

  const res = spawnSync(process.execPath, ["-e", script, fromFile, dbPath], {
    encoding: "utf8",
    timeout: 10_000,
    env: {
      PATH: "",
      HOME: agentDir,
      TMPDIR: agentDir,
      NODE_NO_WARNINGS: "1",
      LANG: "C",
      TZ: "UTC",
      OPENSSL_CONF: "/dev/null",
    },
  });

  if (res.error || res.status !== 0) {
    return {
      exists: true,
      walExists,
      walBytes,
      sessions: [],
      sessionFiles: [],
      messageCount: 0,
      memories: [],
      ftsMemoryCount: 0,
      ftsMessageCount: 0,
      readError: (res.stderr || res.stdout || res.error?.message || `exit ${res.status}`).trim().slice(0, 300),
    };
  }

  const parsed = JSON.parse(res.stdout);
  return {
    exists: true,
    walExists,
    walBytes,
    sessions: parsed.sessions ?? [],
    sessionFiles: parsed.sessionFiles ?? [],
    messageCount: parsed.messageCount ?? 0,
    memories: parsed.memories ?? [],
    ftsMemoryCount: parsed.ftsMemoryCount ?? 0,
    ftsMessageCount: parsed.ftsMessageCount ?? 0,
    readError: null,
  };
}

export function snapshotPiStore(agentDir: string, runtimeDir: string): PiStoreSnapshot {
  const curatedFiles = collectCuratedFiles(agentDir);
  const sessionFiles = collectSessionFiles(agentDir);
  const sqlite = readSqliteSnapshot(agentDir, runtimeDir);

  const curatedDigest = sha(
    JSON.stringify({
      files: curatedFiles.map((f) => [f.relativePath, f.sha256]),
      memories: sqlite.memories.map((m) => [m.target, m.project, m.category, m.content]),
    }),
  );

  const indexDigest = sha(
    JSON.stringify({
      sessions: sqlite.sessions,
      sessionFiles: sqlite.sessionFiles,
      messageCount: sqlite.messageCount,
      ftsMessageCount: sqlite.ftsMessageCount,
    }),
  );

  return {
    at: new Date().toISOString(),
    agentDir,
    curatedFiles,
    sessionFiles,
    sqlite,
    curatedDigest,
    indexDigest,
  };
}
