"""Read only the pinned #7 archive. Never extract archive paths or execute members."""
import contextlib
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import tarfile
import tempfile

REPO = Path(__file__).resolve().parents[1]
ARCHIVE = "8ab98faf630024f1ab53456dd3cf8dd4aeb2ebdb4aeed94240e05ed50646366d"
MANIFEST = "809d1b42479511003b82b35e1ec7df27e5707e3717f8c4eba5037501c8773e97"
G = ".local/benchmark/issue7-g/"


def check(ok, message):
    if not ok:
        raise ValueError(message)


def source(path, size=None, digest=None):
    check(path.is_absolute() and path.resolve(strict=True) == path, "source alias")
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW), "rb") as f:
        st = os.fstat(f.fileno())
        check(stat.S_ISREG(st.st_mode) and st.st_uid == os.getuid()
              and st.st_nlink == 1 and not st.st_mode & 0o077, "unsafe source")
        check(st.st_size == size if size is not None else st.st_size < 65536, "source size")
        data = f.read()
    check(not digest or hashlib.sha256(data).hexdigest() == digest, "source digest")
    return data


def recover(root, archive, entries, wanted):
    # Authenticate the compressed bytes before parsing. Stream every member
    # against the inventory, writing only selected regular files under root.
    remaining = {entry["path"]: entry for entry in entries}
    check(len(remaining) == len(entries) and wanted.keys() <= remaining.keys(), "inventory")
    with gzip.GzipFile(fileobj=io.BytesIO(archive)) as stream, tarfile.open(fileobj=stream, mode="r|") as tar:
        for member in tar:
            path = Path(member.name)
            check(not path.is_absolute() and ".." not in path.parts and str(path) == member.name, "unsafe member")
            name = member.name
            entry = remaining.pop(name)
            mode = int(entry["archive_mode"], 8)
            check(member.size == entry["bytes"] and member.mode == mode, "member metadata")
            check(member.type in (tarfile.REGTYPE, tarfile.AREGTYPE), "unexpected member")
            payload = tar.extractfile(member)
            digest = hashlib.sha256()
            dest = root / wanted[name] if name in wanted else None
            if dest:
                check(root in dest.resolve().parents, "output escape")
                dest.parent.mkdir(parents=True, exist_ok=True)
            with dest.open("xb") if dest else contextlib.nullcontext() as out:
                while True:
                    block = payload.read(1024 * 1024)
                    if not block:
                        break
                    digest.update(block)
                    if dest:
                        out.write(block)
            check(digest.hexdigest() == entry["sha256"], "member digest")
            if dest:
                check(stat.S_IMODE(dest.stat().st_mode) == 0o600, "output mode")
                source(dest, entry["bytes"], entry["sha256"])
        check(not remaining and not stream.read().strip(b"\0"), "incomplete inventory")


def restore(seven):
    os.umask(0o077)
    subprocess.run(["node", "--import", "tsx", "--input-type=module", "-e",
                    "import {deploymentGuard,repository} from './test_case/online/benchmark/io.ts';"
                    "deploymentGuard(repository)"], cwd=REPO, check=True)
    base = REPO / ".local/benchmark"
    base.mkdir(parents=True, exist_ok=True)
    root = Path(tempfile.mkdtemp(prefix="issue8-materials-", dir=base))
    print(root.relative_to(REPO), flush=True)
    meta = json.loads(source(seven / "MANIFEST.json", 7877678, MANIFEST))
    readback = json.loads(source(seven / "READBACK.json"))["files"]
    check(readback["issue7-evidence.tar.gz"]["sha256"] == ARCHIVE
          and readback["MANIFEST.json"]["sha256"] == MANIFEST, "archive receipt")
    private = {e["path"]: "G/" + e["path"][len(G):] for e in meta["members"]
               if e["package"] == "G" and e["path"].startswith(tuple(G + k for k in ("b2/", "c2/", "c3/")))}
    check(len(private) == 74, "private selection")
    recover(root, source(seven / "issue7-evidence.tar.gz", 278202060, ARCHIVE), meta["members"], private)

    proof = dict(archive=ARCHIVE, manifest=MANIFEST, entries=len(meta["members"]), selected=len(private))
    (root / "restore.json").write_text(json.dumps(proof, indent=2) + "\n")
    print(json.dumps(proof))


if __name__ == "__main__":
    restore(Path(sys.argv[1]))
