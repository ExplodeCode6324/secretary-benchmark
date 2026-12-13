import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  resolveProkBotRuntime,
  validateBudgetOptions,
} from "../../online/benchmark/prokbot/variant.ts";

const daemon = fileURLToPath(
  new URL("../../online/benchmark/prokbot/run_daemon.py", import.meta.url),
);
const valid = {
  prokbotVariant: "native-budget-v1" as const,
  manifestSha256: "a".repeat(64),
  maxOutputTokens: 4096,
  measurement: true,
  observeMemoryCompletion: true,
  observeCheckpoints: true,
  disableMultitask: true,
  operatorOwner: "f".repeat(32),
  contextWindowTokens: 100000,
  summaryThresholdTokens: 68000,
  model: "deepseek-flash",
  effort: "low",
  externalBrokerUrl: "http://127.0.0.1:3456/v1",
};
test("X1 variant omitted or explicit, invalid/mixed profiles denied before VM access", () => {
  validateBudgetOptions({});
  validateBudgetOptions({ prokbotVariant: "original" });
  validateBudgetOptions(valid);
  for (const change of [
    { prokbotVariant: "original" },
    { prokbotVariant: undefined },
    { prokbotVariant: "future" },
    { measurement: false },
    { observeCheckpoints: "yes" },
    { manifestSha256: undefined },
    { manifestSha256: "not a digest" },
    { preVerifiedRuntime: {} },
    { maxOutputTokens: "4096" },
    { maxOutputTokens: 4095 },
    { maxOutputTokens: undefined },
    { max_tokens: 4096 },
    { max_completion_tokens: 123 },
    { maxTokens: 1 },
    { max_output_tokens: 2 },
    { maxCompletionTokens: 4096 },
    { contextWindowTokens: 64000 },
    { summaryThresholdTokens: 0 },
    { effort: "high" },
    { model: "different" },
    { operatorOwner: "" },
    { externalBrokerUrl: "http://example.invalid/v1" },
    { disableMultitask: false },
    { observeMemoryCompletion: false },
  ])
    assert.throws(
      () => validateBudgetOptions({ ...valid, ...change } as typeof valid),
      /PROKBOT_NATIVE/,
    );
});
test("X1 dispatch-disabled replay cannot resolve either live runtime", (t) => {
  const was = process.env.BENCHMARK_DISABLE_TARGET;
  t.after(() => {
    if (was === undefined) delete process.env.BENCHMARK_DISABLE_TARGET;
    else process.env.BENCHMARK_DISABLE_TARGET = was;
  });
  process.env.BENCHMARK_DISABLE_TARGET = "1";
  for (const v of ["original", "native-budget-v1"] as const)
    assert.throws(() => resolveProkBotRuntime(v), /N_TARGET_DISABLED/);
});
function guest(script: string) {
  const r = spawnSync(
    "python3",
    [
      "-B",
      "-c",
      `
import sys, importlib.util, json, os
from unittest.mock import patch
from types import SimpleNamespace
from pathlib import Path
from tempfile import TemporaryDirectory
spec=importlib.util.spec_from_file_location("daemon",sys.argv[1])
d=importlib.util.module_from_spec(spec)
spec.loader.exec_module(d)
def fails(code,fn,*args):
    try: fn(*args)
    except RuntimeError as e:
        assert str(e)=="PROKBOT_NATIVE_"+code, str(e)
    else: raise AssertionError("expected "+code)
${script}
`,
      daemon,
    ],
    { timeout: 15000, encoding: "utf8" },
  );
  assert.equal(r.status, 0, r.stdout + r.stderr);
}
test("X1 direct daemon input and both profile readbacks fail closed", () => {
  guest(`
ok=json.loads('${JSON.stringify(valid)}')
ok.update(hostImageId=d.NATIVE_IMAGE,manifestSha256=d.NATIVE_MANIFEST)
assert d.validate_budget_start(ok)
assert not d.validate_budget_start({})
for input in [{"maxOutputTokens":0},{"hostImageId":d.NATIVE_IMAGE},{"manifestSha256":d.NATIVE_MANIFEST}]:
    fails("MIXED_VARIANT",d.validate_budget_start,input)
for key in ("maxOutputTokens","hostImageId","manifestSha256","prokbotVariant"):
    fails("INVALID_BUDGET",d.validate_budget_start,{**ok,key:None})
for value in (False, -1, 0, 4096.0, 4097, "4096"):
    fails("INVALID_BUDGET",d.validate_budget_start,{**ok,"maxOutputTokens":value})
fails("CONFLICTING_BUDGET",d.validate_budget_start,{**ok,"max_tokens":4096})
fails("CHECKPOINT_MODE",d.validate_budget_start,{"observeCheckpoints":True})
profile=dict(providerId="deepseek",id="work",contextWindowTokens=100000,summaryThresholdTokens=68000,model="deepseek-flash",maxOutputTokens=4096)
route=dict(profileId="work",effort="low",fallbacks=[])
live=dict(profiles=[profile],defaultRoute=route,reload=dict(status="applied"))
assert d.verify_budget_readback(live)==4096
for changes in [dict(profiles=[profile,profile]),dict(botRoutes=dict(bot=route)),dict(classifierModel="another"),
                dict(defaultRoute={**route,"fallbacks":[route]}),dict(reload=dict(status="pending"))]:
    fails("READBACK_DRIFT",d.verify_budget_readback,{**live,**changes})
for key in ("model","maxOutputTokens","contextWindowTokens","summaryThresholdTokens","max_completion_tokens"):
    fails("READBACK_DRIFT",d.verify_budget_readback,{**live,"profiles":[{**profile,key:None}]})
`);
});
test("X1 provenance, manifest, license, diff, symlink, exact layers and loaded file drift", () => {
  guest(`
with TemporaryDirectory() as tmp, patch.object(d.Path,"home",return_value=Path(tmp).resolve()):
    root=Path.home()/"prokbot-cache-native-budget-v1"
    root.mkdir(mode=0o700)
    manifest=root/"prokbot-runtime-manifest.json"
    manifest.write_text("{}")
    fails("MANIFEST_DRIFT",d.bound_manifest,True)
    data=root/"ProkBot"
    recipe=data/"host/recipes/host/manifest.json"
    recipe.parent.mkdir(parents=True)
    source=data/"LICENSE"
    other=data/"host/LICENSE"
    source.write_text("local")
    other.write_text("local")
    recipe.write_text("recipe")
    m=dict(cacheDir=str(root),upstream=dict(licenseSha256=d.sha256_text("local"),manifestSha256=d.sha256_text("recipe"),commit="source"))
    other.write_text("changed")
    fails("LICENSE_DRIFT",d.verify_source,m,True)
    other.write_text("local")
    recipe.write_text("drift")
    fails("RECIPE_DRIFT",d.verify_source,m,True)
    recipe.write_text("recipe")
    with patch.object(d,"sh",return_value=SimpleNamespace(stdout="unknown")):
        fails("SOURCE_DRIFT",d.verify_source,m,True)
    (root/"budget.diff").write_text("expected")
    m["diffSha256"]=d.sha256_text("expected")
    with patch.object(d,"sh",side_effect=[SimpleNamespace(stdout=v) for v in ("source","","unexpected")]):
        fails("DIFF_DRIFT",d.verify_source,m,True)
    other.unlink()
    other.symlink_to(source)
    fails("UNSAFE_FILE",d.verify_source,m,True)
with patch.object(d,"sh",return_value=SimpleNamespace(stdout='[{"Id":"other"}]')):
    fails("IMAGE_DRIFT",d.image_pin,"tag","wanted","arm64")
lines=d.sha256_text("license")+"  LICENSE\\n"+d.MEMORY_WRAPPER_OVERLAY_SHA256+"  runtime/host-capabilities.mjs\\n"
with patch.object(d,"sh",return_value=SimpleNamespace(stdout=lines)):
    fails("RUNTIME_FILES_DRIFT",d.verify_runtime_files,dict(upstream=dict(licenseSha256=d.sha256_text("license")),runtimeFilesSha256="0"*64),"container")
`);
});

test("X1 mismatched image ancestry and a still-running former Host reject", () => {
  guest(`
parent=dict(upstream={},images=dict(hostTag="host",hostImageId="p",boxTag="box",boxImageId="b",
                                  baseImages=dict(nodeBookwormSlimId="n",busyboxId="x")))
revised=dict(upstream={},images=dict(hostTag="revised",hostImageId=d.NATIVE_IMAGE),parentHostImageId="p",
             schema="benchmark-prokbot-native-budget-v1",variant=d.NATIVE_VARIANT)
def inspect(command):
    if command[1]=="info": return SimpleNamespace(stdout="lima-prok-b aarch64 isolated")
    return SimpleNamespace(stdout="default" if command[2]=="show" else "unix:///var/run/docker.sock")
with patch.dict(os.environ,{"DOCKER_HOST":"","DOCKER_CONTEXT":""}), patch.object(d,"sh",side_effect=inspect), \\
     patch.object(d,"verify_source"), patch.object(d,"bound_manifest",side_effect=[parent,revised]), \\
     patch.object(d,"image_pin",side_effect=[["base"],[],[],[],["unexpected"]]):
    fails("LAYER_DRIFT",d.verify_installation,d.NATIVE_VARIANT)
ctrl=d.ProkBotRunController()
info={"Id":"owned","State":{"Status":"running","Running":True,"Pid":123},"Config":{"Labels":{}}}
with patch.object(d,"sh",return_value=SimpleNamespace(stdout=json.dumps([info]))),patch.object(ctrl,"_is_owned_by_self",return_value=True):
    fails("EXIT_UNCONFIRMED",ctrl._stopped_host,{"pid":123,"containerId":"owned"})
`);
});
