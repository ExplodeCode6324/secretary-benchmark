import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { prokBotMemoryObserverSourceDigests } from "../../online/benchmark/prokbot/runtime.ts";

const daemon = fileURLToPath(new URL("../../online/benchmark/prokbot/run_daemon.py", import.meta.url));
function python(t: any, body: string) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "observer-daemon-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const script = path.join(dir, "test.py");
  fs.writeFileSync(script, `import importlib.util, json, sys, base64, copy, time\nfrom pathlib import Path\nfrom types import SimpleNamespace\nfrom unittest.mock import patch\nspec=importlib.util.spec_from_file_location("daemon",sys.argv[1])\nm=importlib.util.module_from_spec(spec)\nspec.loader.exec_module(m)\nroot=Path(sys.argv[2])\n${body}\nprint("PASS")\n`);
  const result = spawnSync("python3", [script, daemon, dir], { encoding: "utf8", timeout: 30_000, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /PASS/);
}

test('v9 observer services pending work during a blocking call and joins before stop',t=>{
 python(t,`
import threading
c=m.ProkBotRunController(); c.shell_guard={"enabled":True}
pending=threading.Event(); seen=threading.Event(); calls=[]
def observe():
    calls.append("observe")
    if pending.is_set(): seen.set()
c._shell_guard_observe_locked=observe
c._start_shell_guard_observer()
pending.set()
assert seen.wait(2), "blocking native summarize starved context observer"
c._stop_shell_guard_observer()
count=len(calls); time.sleep(0.4)
assert len(calls)==count and c.shell_guard_observer_thread is None
c._shell_guard_observe_locked=lambda: (_ for _ in ()).throw(RuntimeError("context failure"))
sealed=[]; c._shell_guard_admin=lambda action,data: sealed.append((action,data))
c._start_shell_guard_observer(); time.sleep(0.5); c._stop_shell_guard_observer()
assert sealed==[("violate",{"code":"PROKBOT_V9_GUARD_OBSERVER_FAILED"})]
assert "context failure" in c.shell_guard_observer_error
`);
});

test('failed stopped guard capture retains its owned volume and private directory',t=>{
 python(t,`
c=m.ProkBotRunController(); c.shell_guard={"enabled":True}; c.started=True
c.project="prokb-d-fixture"; c.owner_token="a"*32; c.run_dir=root; c.owns_run_dir=True
c.owned_volumes=[{"name":"prokb-d-fixture_host-data"}]
(root/"owner.json").write_text(json.dumps({"ownerToken":c.owner_token,"project":c.project}))
(root/"guard-copy").write_text("preserved")
c._shell_guard_stopped_snapshot=lambda reason: (_ for _ in ()).throw(RuntimeError("docker cp failed"))
calls=[]
c._cleanup_owned_docker=lambda **kw: calls.append(kw) or {}
with patch.object(m,"sh",lambda *args,**kw: SimpleNamespace(stdout="",stderr="",returncode=0)):
    result=c.handle_stop({})
assert calls==[{"remove_volumes":False}]
assert (root/"guard-copy").read_text()=="preserved"
assert result["retainedVolumes"]==["prokb-d-fixture_host-data"] and not result["runDirRemoved"]
closure=result["shellGuardClosure"]
assert closure["captureFailed"] and closure["evidenceRetained"] and closure["nativeStopCompleted"]
assert closure["errors"]==["PROKBOT_V9_CLOSURE_CAPTURE_FAILED"]
`);
});

test("daemon rejects malformed opt-in/source before locks or Docker; digest pins match runtime export", (t) => {
  const pins = prokBotMemoryObserverSourceDigests();
  python(t, `
assert m.MEMORY_WRAPPER_BASE_SHA256 == ${JSON.stringify(pins.overlayBaseSha256)}
assert m.MEMORY_WRAPPER_OVERLAY_SHA256 == ${JSON.stringify(pins.overlaySha256)}
assert m.MEMORY_LIBRARY_SHA256 == ${JSON.stringify(pins.librarySha256)}
assert m.memory_observer_source({}) is None
assert m.memory_observer_source({"observeMemoryCompletion": False}) is None
source=b"// observer"
payload={"observeMemoryCompletion": True, "memoryObserverSourceBase64":base64.b64encode(source).decode(),"memoryObserverSha256":m.hashlib.sha256(source).hexdigest()}
assert m.memory_observer_source(payload) == source
for invalid in [{"observeMemoryCompletion":"true"}, {"observeMemoryCompletion":1}, {"memoryObserverSha256":"x"},
                {**payload,"memoryObserverSha256":"0"*64}, {**payload,"memoryObserverSourceBase64":"bad%"}, {"observeMemoryCompletion":True}]:
    controller=m.ProkBotRunController()
    controller._acquire_project_lock=lambda *args: (_ for _ in ()).throw(AssertionError("allocated before validation"))
    try:
        controller.handle_start({"brokerMode":"offline_fixture","hostImageId":"host","boxImageId":"box",**invalid})
        raise AssertionError("invalid opt-in accepted")
    except RuntimeError as error:
        assert "OBSERVER" in str(error), str(error)
`);
});

test("overlay exact anchor/base/output checks, readonly Host-only mounts, and default launch arguments unchanged", (t) => {
  python(t, `
source="// test wrapper, not vendor code\\n"+m.MEMORY_WRAPPER_ANCHOR
expected=source+m.MEMORY_WRAPPER_INSERT
original_base=m.MEMORY_WRAPPER_BASE_SHA256
try:
    m.memory_wrapper_overlay(source)
    raise AssertionError("wrong source accepted")
except RuntimeError as e:
    assert "BASE_MISMATCH" in str(e)
with patch.object(m,"MEMORY_WRAPPER_BASE_SHA256",m.sha256_text(source)), patch.object(m,"MEMORY_WRAPPER_OVERLAY_SHA256",m.sha256_text(expected)):
    assert m.memory_wrapper_overlay(source) == expected
    for bad in ["",m.MEMORY_WRAPPER_ANCHOR*2]:
        with patch.object(m,"MEMORY_WRAPPER_BASE_SHA256",m.sha256_text(bad)):
            try:
                m.memory_wrapper_overlay(bad)
                raise AssertionError("ambiguous anchor accepted")
            except RuntimeError as e:
                assert "ANCHOR_MISMATCH" in str(e)
    with patch.object(m,"MEMORY_WRAPPER_OVERLAY_SHA256","0"*64):
        try:
            m.memory_wrapper_overlay(source)
            raise AssertionError("wrong output pin accepted")
        except RuntimeError as e:
            assert "OVERLAY_MISMATCH" in str(e)

    def launch(enabled):
        calls=[]
        c=m.ProkBotRunController(); c.owner_token="a"*32
        c._check_docker_collisions=lambda *args: None
        c._cleanup_owned_docker=lambda **kw: {}
        c._inspect_resource_identity=lambda *args: {"id":"id","labels":{m.LABEL_MANAGED:"true",m.LABEL_PROJECT:c.project,m.LABEL_OWNER:c.owner_token}}
        def sh(cmd,**kwargs):
            calls.append(cmd)
            if "--name" in cmd and cmd[cmd.index("--name")+1].endswith("-host"):
                # Halt at native launch; no actual Docker/network/model call in this test.
                mounts=[cmd[i+1] for i,v in enumerate(cmd) if v=="-v"]
                for mounted in mounts:
                    if mounted.endswith(":ro"):
                        assert (Path(mounted.split(":")[0]).stat().st_mode & 0o777)==0o444
                raise RuntimeError("STOP_AFTER_HOST")
            if cmd[:3]==["docker","network","inspect"]:
                return SimpleNamespace(stdout=json.dumps([{"IPAM":{"Config":[{"Gateway":"127.0.0.1"}]}}]))
            if "readFileSync" in cmd[-1]: return SimpleNamespace(stdout=source)
            return SimpleNamespace(stdout="id",returncode=0)
        broker=lambda *args: SimpleNamespace(url="http://127.0.0.1:1/v1",port=1,capability="fixture-only",close=lambda:None)
        payload={"project":"observer-test","runsRoot":str(root/("on" if enabled else "off")),"brokerMode":"offline_fixture","hostImageId":"host","boxImageId":"box"}
        if enabled:
            payload.update(observeMemoryCompletion=True,memoryObserverSourceBase64=base64.b64encode(b"// observer").decode(),memoryObserverSha256=m.hashlib.sha256(b"// observer").hexdigest())
        with patch.object(m,"sh",sh),patch.object(m,"LocalMockBroker",broker):
            try:
                c.handle_start(payload)
                raise AssertionError("mock did not stop")
            except RuntimeError as e:
                assert "STOP_AFTER_HOST" in str(e), str(e)
        return calls
    off,on=launch(False),launch(True)
    host=lambda calls: next(c for c in calls if "--name" in c and c[c.index("--name")+1].endswith("-host"))
    box=lambda calls: next(c for c in calls if "--name" in c and c[c.index("--name")+1].endswith("-box"))
    assert box(off)==box(on)
    opted=host(on); legacy=host(off)
    filtered=[]
    i=0
    while i<len(opted):
        if opted[i]=="-v" and "/observer/" in opted[i+1]: i+=2
        else: filtered.append(opted[i]); i+=1
    assert legacy==filtered
    assert not any("prok-observer" in str(c) for c in off)
    assert not any("prok-observer" in arg for arg in box(on))
    assert any("/data/prok-observer" in str(c) for c in on)
`);
});

test("readiness fails closed for absent/unobserved, bad digest, dead/stale PID, old boot and I/O evidence", (t) => {
  python(t, `
c=m.ProkBotRunController(); c.memory_observer_sha256="1"*64
host={"containerId":"container","startedAt":"2026-12-03T00:00:00Z"}
observation={"schema":"prok-native-memory-observer-v1","bootId":"boot","pid":19,"pidAlive":True,"processStartedAt":host["startedAt"],
"readiness":{"attached":True,"currentService":"observed","attachedAt":host["startedAt"],"serviceGeneration":1},
"digests":{"wrapper":{"path":m.MEMORY_WRAPPER_PATH,"sha256":m.MEMORY_WRAPPER_OVERLAY_SHA256},
"observer":{"path":m.MEMORY_OBSERVER_PATH,"sha256":c.memory_observer_sha256},"library":{"path":"/data/runtime/host-library-reliable.cjs","sha256":m.MEMORY_LIBRARY_SHA256},
"loadedWrapperSha256":m.MEMORY_WRAPPER_OVERLAY_SHA256,"loadedObserverSha256":c.memory_observer_sha256},"writeErrors":0,"records":[]}
assert c._memory_observer_ready_reason(observation,host) is None
assert c._memory_observer_ready_reason(observation,host,"boot")=="old-boot"
changes=[("readiness","attached",False), ("readiness","currentService","absent"), ("readiness","currentService","unobserved"),
("digests","loadedObserverSha256","0"*64), (None,"pidAlive",False), (None,"processStartedAt","2020-01-01T00:00:00Z"),
(None,"writeErrors",1), (None,"readError","parse"), (None,"bootId","")]
for group,key,value in changes:
    invalid=copy.deepcopy(observation); (invalid[group] if group else invalid)[key]=value
    assert c._memory_observer_ready_reason(invalid,host) is not None, (group,key)
invalid=copy.deepcopy(observation); invalid["digests"]["library"]["sha256"]="0"*64
assert c._memory_observer_ready_reason(invalid,host)=="digest"
c.observe_memory_completion=True; c.started=True
c._read_memory_observer=lambda *args,**kw: invalid
try:
    c._wait_for_memory_observer(time.monotonic()+0.01,host)
    raise AssertionError("not ready accepted")
except RuntimeError as e: assert "NOT_READY" in str(e)
try:
    c.handle_deliver({"sequence":1,"text":"must not reach native"})
    raise AssertionError("input admitted")
except RuntimeError as e: assert "input blocked" in str(e)
# Late attachment succeeds without widening the caller deadline; no receipt is invented.
sequence=[invalid,observation]
c._read_memory_observer=lambda *args,**kw: sequence.pop(0)
ready=c._wait_for_memory_observer(time.monotonic()+1,host)
assert c.memory_observer_ready
assert ready["memoryObserver"]["bootId"]=="boot"
assert ready["memoryObserverReadyLatencyMs"]>=100
assert "records" not in ready["memoryObserver"]
# Expired startup budget performs zero extra reads.
c._read_memory_observer=lambda *args,**kw: (_ for _ in ()).throw(AssertionError("extended deadline"))
try:
    c._wait_for_memory_observer(time.monotonic()-1,host)
    raise AssertionError("expired deadline accepted")
except RuntimeError as e: assert "NOT_READY" in str(e)
`);
});

test("restart invalidates input readiness before stopping Host and cannot recover it on failed reattachment", (t) => {
  python(t, `
c=m.ProkBotRunController(); c.started=True; c.project="observer-test"; c.agent_id="bot"
c.observe_memory_completion=True; c.memory_observer_ready=True; c.memory_observer_boot="previous"
c._inspect_host_container=lambda: {"containerId":"host","brokerIp":"127.0.0.1","startedAt":"2026-12-03T00:00:00Z"}
c._snapshot_memory_store=lambda: {"digest":"same"}
c._api_call=lambda *args,**kw: []
c._admin_req=lambda *args,**kw: {}
c._wait_for_host_ready=lambda **kw: None
c._read_memory_observer=lambda *args,**kw: (_ for _ in ()).throw(RuntimeError("missing attachment"))
def sh(cmd,**kw):
    assert not c.memory_observer_ready
    return SimpleNamespace(stdout="",returncode=0)
with patch.object(m,"sh",sh),patch.object(m.urllib.request,"urlopen",lambda *a,**k: SimpleNamespace(read=lambda:b"{}")):
    try:
        c.handle_restart_host({"startupTimeoutSec":0})
        raise AssertionError("restart with no observer accepted")
    except RuntimeError as e: assert "NOT_READY" in str(e), str(e)
assert not c.memory_observer_ready
try:
    c.handle_deliver({"sequence":1,"text":"blocked"})
    raise AssertionError("input admitted after failed restart")
except RuntimeError as e: assert "input blocked" in str(e)
`);
});

test('measurement exports partial transcript while native delivery is still active',t=>{
 python(t,`
import threading, io
c=m.ProkBotRunController(); c.measurement=True; c.agent_id="fixture"
entered=threading.Event(); release=threading.Event()
def deliver(data, activity=None):
    assert activity is None and data == {"observeWhileRunning":True}
    entered.set(); release.wait(2); return {"idle":False}
c.handle_deliver=deliver
c._api_call=lambda method,args: [{"id":"partial","kind":"send-message"}]
c.handle_stop=lambda data: release.set() or {"stopped":True}
c.has_owned_resources=lambda: False
def inputs():
    yield json.dumps({"id":"d","command":"deliver","data":{"observeWhileRunning":True}})
    assert entered.wait(1)
    yield json.dumps({"id":"e","command":"export"})
    yield json.dumps({"id":"s","command":"stop"})
out=io.StringIO()
with patch.object(m,"ProkBotRunController",lambda:c), patch.object(sys,"stdin",inputs()), patch.object(sys,"stdout",out):
    m.main()
rows=[json.loads(s) for s in out.getvalue().splitlines()]
exported=next(r for r in rows if r["id"]=="e")
assert exported["result"]["partialTranscript"][0]["id"]=="partial", exported
`);
});
