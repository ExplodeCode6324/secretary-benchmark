"""Read the #122 private tar stream without extracting files or executing members."""
import base64
from collections import Counter, defaultdict
import gzip
from hashlib import sha256
import json
import re
import sys
import tarfile


def require(ok, code):
    if not ok:
        raise ValueError(code)


def digest(data):
    return sha256(data).hexdigest()


def send(name, value):
    # Arbitrary v2 JSON (including original execution and grade) stays on the private pipe.
    data = value if isinstance(value, bytes) else json.dumps(value, separators=(',', ':')).encode()
    sys.stdout.buffer.write((str(len(data)) + ' ' + name + '\n').encode())
    sys.stdout.buffer.write(data)


def native(files):
    # Frozen v2 only. This source is deliberately not available to live v3 observers.
    def obj(ref):
        data = files['secretary-target/core/' + ref['path']]
        require(digest(data) == ref['sha256'] and len(data) == ref['bytes'], 'OBJECT_CHANGED')
        return json.loads(data)

    contexts, jobs, reads, payloads = {}, {}, [], []
    events = Counter()
    event_ids = {}
    for line in files['secretary-target/core/journal.jsonl'].splitlines():
        entry = json.loads(line)
        raw = base64.b64decode(entry['payload_b64'], validate=True)
        require(digest(raw) == entry['sha256'], 'JOURNAL_CHANGED')
        tx = json.loads(raw)
        for m in tx['mutations']:
            if m['object_type'] in ('CompactionJob', 'MemoryExtractionJob', 'AuthorizationRequest'):
                j = obj(m['snapshot'])
                job = jobs.setdefault(m['object_id'], dict(kind=m['object_type'], stages=[]))
                job['stages'].append({k: j[k] for k in (
                    'revision', 'state', 'updated_at', 'merged', 'mode', 'next_attempt_at',
                    'retry_round', 'source_start_sequence', 'source_end_sequence') if k in j})
        for log in tx['log_records']:
            event_ids[log['event_id']] = log['event_type']
            kind = log['event_type']
            events[kind] += 1
            if kind == 'model.context':
                c = obj(log['payload'])
                contexts[c['id']] = dict(role=c['purpose'], budget=c.get('request_budget'))
            elif kind == 'model.payload':
                p = obj(log['payload'])
                payloads.append(dict(call=p['call_id'], context=p['context_id'], seq=log['sequence'],
                                     sha=p['payload_ref']['sha256'], method=p['count_method'],
                                     estimate=p['inputTokens'], outputLimit=p['outputTokens']))
            elif kind == 'main.tool.result':
                tool = obj(log['payload'])
                match = re.search('memory_(read|search)', tool.get('key', ''))
                if match:
                    result = dict(sequence=log['sequence'], tool=match[0], source=None)
                    if match[0] == 'memory_read':
                        for block in tool.get('result', {}).get('content', []):
                            try:
                                value = json.loads(block.get('text', ''))
                            except ValueError:
                                continue
                            # V2 memory_read can also return World, a batch, or working
                            # memory. Only nonempty readLog slices count here.
                            if not isinstance(value, dict):
                                continue
                            event = value.get('event_id')
                            body = value.get('body')
                            if (event in event_ids and event_ids[event] == value.get('event_type')
                                    and isinstance(body, str) and body and 'body_hash' in value
                                    and 'offset' in value and 'total_length' in value):
                                result.update(source=event, eventType=event_ids[event],
                                              offset=value['offset'], length=len(body))
                    reads.append(result)
    for p in payloads:
        p.update(contexts.get(p['context'], {}))
    return dict(payloads=payloads, jobs=jobs, readResults=reads, crops=events['context.compacted'])


def usage(data):
    # Read actual OpenAI-compatible JSON or SSE usage. No text search through assistant content.
    try:
        return json.loads(data).get('usage')
    except (ValueError, AttributeError):
        for line in reversed(data.splitlines()):
            if line.startswith(b'data:') and b'"usage"' in line:
                try:
                    u = json.loads(line[5:]).get('usage')
                    if u:
                        return u
                except (ValueError, AttributeError):
                    continue
    return None


def summarize(files):
    calls = defaultdict(dict)
    sessions = []
    for path, data in files.items():
        if path.startswith('pi-home/agent/sessions/'):
            sessions.append(dict(sha=digest(data), compactions=sum(
                json.loads(line).get('type') == 'compaction' for line in data.splitlines() if line)))
        if not path.startswith('transport/'):
            continue
        key, ext = path[10:].split('.', 1)
        call = calls[key]
        if ext == 'receipt.json':
            r = json.loads(data)
            require(r['id'] == key, 'TRANSPORT_ID')
            call.update({k: r.get(k) for k in ('id', 'seq', 'startedAt', 'finishedAt',
                                              'http', 'complete', 'servedModel', 'maxTokens')})
        elif ext == 'request.json':
            call.update(request=digest(data), requestBytes=len(data), model=json.loads(data)['model'])
        elif ext == 'response':
            call.update(response=digest(data), usage=usage(data))
    for call in calls.values():
        require(all(k in call for k in ('request', 'response', 'id')), 'TRANSPORT_INCOMPLETE')
    return dict(wire=sorted(calls.values(), key=lambda x: x['seq']), sessions=sessions,
                core=native(files) if 'secretary-target/core/journal.jsonl' in files else None)


def replay(cfg):
    manifest = open(cfg['manifest'], 'rb').read()
    require(digest(manifest) == cfg['sha256'], 'MANIFEST_CHANGED')
    index = json.loads(manifest)
    del manifest
    members = {x['path']: x for x in index['members']}
    require(len(members) == index['memberCount'] == len(index['members']), 'DUPLICATE_MEMBER')
    root_map = {value: key for key, value in cfg['roots'].items()}
    require(len(root_map) == 3 and root_map.keys() <= set(index['roots']), 'ROOT_MISSING')
    seen, seals, coverage = set(), {}, Counter()
    current, files = None, {}
    # Check the compressed stream as well as the per-file SHA-256. No pathname from a tar
    # header is opened. Only authenticated members from the three selected roots go to JS.
    with open(cfg['archive'], 'rb') as source:
        h = sha256()
        for block in iter(lambda: source.read(2 ** 20), b''):
            h.update(block)
        require(h.hexdigest() == index['archiveSHA256'], 'ARCHIVE_CHANGED')
        source.seek(0)
        with gzip.GzipFile(fileobj=source) as gz, tarfile.open(fileobj=gz, mode='r|', bufsize=131072) as tar:
            for m in tar:
                tar.members.clear()
                path = m.name
                require(path in members and path not in seen and not path.startswith('/')
                        and '..' not in path.split('/') and '\\' not in path, 'INVALID_MEMBER')
                seen.add(path)
                x = members[path]
                if m.isdir() and x['type'] == 'dir':
                    continue
                require(m.isfile() and x['type'] == 'file' and m.size == x['bytes'], 'MEMBER_TYPE_SIZE')
                data = tar.extractfile(m).read()
                require(digest(data) == x['sha256'], 'MEMBER_CHANGED')
                root, name = path.split('/', 1)
                if root not in root_map:
                    continue
                group = root_map[root]
                coverage[group] += 1
                if name.endswith(('sealed-v2.json', 'sealed-grade-v2.json')):
                    seal = json.loads(data)
                    require(seal['schema'] == 'measurement-seal-v2', 'V2_SEAL_SCHEMA')
                    folder = path.rsplit('/', 1)[0] + '/'
                    for key, expected in seal['hashes'].items():
                        require(members.get(folder + key, {}).get('sha256') == expected
                                and expected, 'V2_SEAL_MEMBER')
                    fileset = seal['hashes']
                    need = ['grade.json'] if name.endswith('grade-v2.json') else (
                        ['result.json'] if name.startswith('runs/') else ['plan-v2.json', 'execution-v2.json'])
                    require(all(key in fileset for key in need), 'V2_SEAL_REQUIRED')
                    if name == 'sealed-v2.json':
                        # All selected transport and journal evidence must be covered by
                        # the original v2 seal, not just by the later archive.
                        for member, desc in members.items():
                            if desc['type'] == 'file' and member.startswith(folder + 'runs/'):
                                rel = member[len(folder):]
                                if re.match(r'runs/\d+/(?:transport/|secretary-target/core/|pi-home/agent/sessions/|result\.json|sealed-v2\.json)', rel):
                                    require(rel in fileset, 'UNSEALED_SOURCE')
                    seals[group+'/'+name] = dict(members=len(fileset), sha256=x['sha256'])
                if group == "first" and re.fullmatch(r"runs/16/transport/[^/]+\.receipt\.json", name):
                    send("first/interrupted", data)
                if re.fullmatch(r'(?:execution|plan|prepared)-v2.json|grades-v2/[^/]+/grade.json', name):
                    send(group+'/'+name, data)
                run = re.fullmatch(r'runs/(\d+)/(transport/.*|secretary-target/core/.*|pi-home/agent/sessions/.*\.jsonl)', name)
                if run and group != 'first':
                    ref = group + '/runs/' + run[1]
                    if current and current != ref:
                        send(current, summarize(files))
                        files.clear()
                    current = ref
                    files[run[2]] = data
    if current:
        send(current, summarize(files))
    require(len(seen) == len(members), 'MISSING_MEMBER')
    send('verified', dict(archive=index['archiveSHA256'], members=len(seen), coverage=coverage, seals=seals))


if __name__ == '__main__':
    try:
        replay(json.load(sys.stdin))
    except Exception as error:
        code = str(error) if isinstance(error, ValueError) else ''
        sys.stderr.write(code if re.fullmatch('[A-Z0-9_]+', code) else 'ARCHIVE_' + type(error).__name__)
        sys.exit(1)
