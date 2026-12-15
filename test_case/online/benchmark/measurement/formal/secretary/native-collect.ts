/** Private H2 only. No worker-supplied path is ever opened. */
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual as equal } from "node:util";
import {
  deploymentGuard,
  noLinks,
  repository,
  requireThat as check,
  sha,
} from "../../../io.ts";
import type { Cursor } from "../../v3/contract.ts";
import type { FormalRun } from "../run.ts";
import {
  coreRoot,
  nativeEvidence,
  nativeVersion,
  journalSlice,
  emptyPoint,
  absentBaseline,
} from "./native-store.ts";
import type { Boundary, FileEntry, NativePack, Stamp } from "./native-proof.ts";

function stamp(s: fs.BigIntStats): Stamp {
  check(
    s.uid === BigInt(process.getuid!()) &&
      (s.isDirectory() || (s.isFile() && s.nlink === 1n)),
    "NATIVE_UNSAFE_ENTRY",
  );
  return {
    kind: s.isDirectory() ? "directory" : "file",
    dev: String(s.dev),
    ino: String(s.ino),
    links: Number(s.nlink),
    bytes: Number(s.size),
    mtime: String(s.mtimeNs),
    ctime: String(s.ctimeNs),
    mode: Number(s.mode),
  };
}
function stat(file: string) {
  return stamp(fs.lstatSync(file, { bigint: true }));
}
function stable(file: string) {
  noLinks(file);
  check(fs.realpathSync(file) === file, "NATIVE_ALIAS");
  const before = stat(file);
  check(before.kind === "file", "NATIVE_FILE");
  const fd = fs.openSync(
    file,
    fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
  );
  try {
    const opened = () => stamp(fs.fstatSync(fd, { bigint: true }));
    check(equal(before, opened()), "NATIVE_REPLACEMENT");
    const data = fs.readFileSync(fd);
    noLinks(file);
    check(
      data.length === before.bytes &&
        equal(before, opened()) &&
        equal(before, stat(file)) &&
        fs.realpathSync(file) === file,
      "NATIVE_DRIFT",
    );
    return { data, stamp: before };
  } finally {
    fs.closeSync(fd);
  }
}

function workspace(core: string, objects: Map<string, Buffer>) {
  const list: FileEntry[] = [];
  const visit = (relative: string) => {
    const file = path.join(core, relative);
    noLinks(file);
    check(fs.realpathSync(file) === file, "NATIVE_ALIAS");
    const before = stat(file);
    if (before.kind === "directory") {
      list.push({ path: relative, stamp: before });
      for (const name of fs.readdirSync(file).sort())
        visit(relative + "/" + name);
    } else {
      const { data } = stable(file),
        digest = sha(data);
      objects.set(digest, data);
      list.push({ path: relative, stamp: before, sha256: digest });
    }
    check(equal(before, stat(file)), "NATIVE_DRIFT");
  };
  visit("workspaces");
  return list;
}

function collect(domain: string, generation: number, prior: Boundary | null) {
  const core = coreRoot(domain);
  deploymentGuard(repository, core);
  const file = path.join(core, "journal.jsonl");
  const { data, stamp: journal } = stable(file);
  const offset = prior?.journal.bytes ?? 0;
  check(
    !prior ||
      (journal.dev === prior.journal.dev &&
        journal.ino === prior.journal.ino &&
        sha(data.subarray(0, offset)) === prior.journalHash),
    "NATIVE_PREFIX",
  );
  const objects = new Map<string, Buffer>();

  const read = (digest: string) => {
    const b =
      objects.get(digest) ?? stable(path.join(core, "objects", digest)).data;
    objects.set(digest, b);

    return b;
  };
  const slice = journalSlice(
    data.subarray(offset),
    read,
    prior?.point ?? emptyPoint,
    generation,
  );
  const files = workspace(core, objects);
  const again = stable(file);
  check(equal(journal, again.stamp) && data.equals(again.data), "NATIVE_DRIFT");
  const boundary: Boundary = {
    point: slice.points.at(-1)!,
    journal,
    journalHash: sha(data),
    files,
  };
  return { boundary, objects, delta: data.subarray(offset) };
}

type Context = {
  owner: string;
  generation: number;
  session: string;
  cursor: Cursor;
  instance: string;
};
export function nativeCollector(run: FormalRun, root: string) {
  const {
      spec,
      frozen: { freeze },
    } = run,
    { domain } = spec.bindings;
  check(
    spec.bindings.evidence === nativeEvidence &&
      coreRoot(domain) === path.join(root, "home/core"),
    "NATIVE_DOMAIN",
  );
  const known = new Set<string>();
  let prior: Boundary | null = null;
  for (const ref of run.refs.filter(
    (r) => r.source === "secretary.native-store",
  )) {
    check("value" in ref.content, "NATIVE_STORE");
    const pack = run.json(ref.content.value) as NativePack;
    check(
      pack.version === nativeVersion &&
        pack.freeze === freeze &&
        pack.run === spec.plan.run &&
        pack.domain === domain,
      "NATIVE_VERSION",
    );
    for (const [id] of pack.objects) known.add(id);
    prior = pack.end;
  }
  const base = { version: nativeVersion, domain, run: spec.plan.run, freeze };
  let pending: ReturnType<typeof collect> | undefined;
  function initial(generation: number) {
    if (!prior) {
      const core = coreRoot(domain);
      deploymentGuard(repository, core);
      check(
        generation === 1 && !fs.lstatSync(core, { throwIfNoEntry: false }),
        "NATIVE_REUSE",
      );
    } else {
      const core = coreRoot(domain);
      deploymentGuard(repository, core);
      const journal = stable(path.join(core, "journal.jsonl"));
      check(
        equal(prior.journal, journal.stamp) &&
          sha(journal.data) === prior.journalHash &&
          equal(workspace(core, new Map()), prior.files),
        "NATIVE_RECOVERY_DRIFT",
      );
    }
    return { ...base, generation, initial: prior ?? absentBaseline };
  }
  function before(c: Context) {
    const state = collect(domain, c.generation, prior);
    const { boundary: end, objects, delta } = state;
    check(
      end.point.sequence === c.cursor.sequence &&
        end.point.digest === c.cursor.digest,
      "NATIVE_WATERMARK",
    );
    const pack: Omit<NativePack, "inventory"> = {
      ...base,
      ...c,
      end,
      journal: delta.toString("base64"),
      objects: [...objects]
        .filter(([id]) => !known.has(id))
        .map(([id, b]) => [id, b.toString("base64")]),
    };
    pending = state;
    return pack;
  }
  function after(c: Context) {
    const final = collect(domain, c.generation, prior);
    check(
      pending &&
        equal(final.boundary, pending.boundary) &&
        equal(final.objects, pending.objects),
      "NATIVE_CLOSED_DRIFT",
    );
    prior = final.boundary;
    for (const id of final.objects.keys()) known.add(id);
    pending = undefined;
    return { ...base, ...c, end: prior };
  }
  return { initial, before, after };
}
