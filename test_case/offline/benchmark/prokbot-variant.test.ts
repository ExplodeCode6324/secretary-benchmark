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

test("P4 launch and reload bind the exact window, threshold, capabilities and effort", () => {
  const profile = {
    ...valid,
    model: "deepseek-v4.1-flash",
    effort: "none",
    contextWindowTokens: 128000,
    summaryThresholdTokens: 87040,
  };
  for (const w of [128000, 128001, 1000000]) {
    const o = {
      ...profile,
      contextWindowTokens: w,
      summaryThresholdTokens: Math.floor((68 * w) / 100),
    };
    validateBudgetOptions(o);
    validateBudgetOptions({
      ...o,
      prokbotVariant: "original",
      maxOutputTokens: undefined,
      manifestSha256: undefined,
    });
  }
  for (const bad of [
    { contextWindowTokens: 127999 },
    { contextWindowTokens: 128000.5 },
    { contextWindowTokens: 1000001 },
    { summaryThresholdTokens: 87039 },
    { effort: "low" },
    { effort: "default" },
    { model: "deepseek-flash" },
    { observeCheckpoints: false },
  ]) {
    assert.throws(
      () => validateBudgetOptions({ ...profile, ...bad }),
      /PROKBOT_NATIVE_INVALID_PROFILE/,
    );
  }
  guest(`
ok=json.loads('${JSON.stringify(profile)}')
ok.update(hostImageId=d.NATIVE_IMAGE,manifestSha256=d.NATIVE_MANIFEST)
assert d.validate_budget_start(ok)
for change in [dict(effort="low"),dict(effort="default"),dict(contextWindowTokens=128000.5),
               dict(contextWindowTokens=127999),dict(summaryThresholdTokens=87039),
               dict(model="deepseek-flash"),dict(observeCheckpoints=False)]:
    fails("INVALID_PROFILE",d.validate_budget_start,{**ok,**change})
profile=dict(providerId="deepseek",id="work",contextWindowTokens=128000,summaryThresholdTokens=87040,
             model=ok["model"],maxOutputTokens=4096,efforts=d.WORK_EFFORTS)
route=dict(profileId="work",effort="none",fallbacks=[])
live=dict(profiles=[profile],defaultRoute=route,reload=dict(status="applied"))
args=(ok["model"],"none",128000,87040)
assert d.verify_budget_readback(live,*args)==4096
for change in [dict(efforts=["none"]),dict(contextWindowTokens=128001),dict(summaryThresholdTokens=87039),
               dict(contextWindowTokens=128100,summaryThresholdTokens=87108),dict(maxOutputTokens=16000)]:
    fails("READBACK_DRIFT",d.verify_budget_readback,{**live,"profiles":[{**profile,**change}]},*args)
for change in [dict(effort="low"),dict(fallbacks=[route]),dict(tiers=dict(other=route))]:
    fails("READBACK_DRIFT",d.verify_budget_readback,{**live,"defaultRoute":{**route,**change}},*args)
`);
});

test(
  "P4 fixed Host images serialize global auto-review independently of session effort",
  {
    skip: process.env.BENCHMARK_PROKBOT_P4_ROUTES !== "1",
  },
  async (t) => {
    const { execOnRuntimeHost } =
      await import("../../online/benchmark/prokbot/guest.ts");
    const { read, sha } = await import("../../online/benchmark/io.ts");
    const input = read(
      fileURLToPath(new URL("./prokbot-route-probe.mjs", import.meta.url)),
    ).toString("utf8");
    for (const variant of ["original", "native-budget-v1"] as const) {
      const { executor, hostImageId, manifestSha256 } =
        resolveProkBotRuntime(variant);
      const r = execOnRuntimeHost(
        executor,
        "docker",
        [
          "run",
          "--rm",
          "-i",
          "--network",
          "none",
          "--pull",
          "never",
          "--read-only",
          "--cap-drop",
          "ALL",
          "--security-opt",
          "no-new-privileges",
          "--tmpfs",
          "/tmp:rw,noexec,nosuid,nodev,size=8m",
          "--entrypoint",
          "node",
          hostImageId,
          "--input-type=module",
          "-",
          variant,
        ],
        { input },
      );
      const receipt = JSON.parse(r.stdout);
      assert.equal(receipt.arms.length, 4);
      assert.equal(
        receipt.source["runtime/host-auto-review.mjs"],
        variant === "original"
          ? "143c636e04676b85ff6a2ccebb5e2a5b7a8b902e63e1dca69ddb0ab1677305f5"
          : "6328a9e68815b1c904cf4219aabbd8fad91a15d559a06068ae1542558b3ad090",
      );
      t.diagnostic(
        JSON.stringify({
          variant,
          hostImageId,
          manifestSha256,
          probe: sha(input),
          receipt: sha(r.stdout),
          ...receipt,
        }),
      );
    }
  },
);

test(
  "P4 native defaults verify both installed images and preserve explicit historical settings",
  {
    skip: process.env.BENCHMARK_PROKBOT_P4_ROUTES !== "1",
  },
  async () => {
    const { prokbotSettings } =
      await import("../../online/benchmark/measurement/formal/prokbot/settings.ts");
    const { workEffort } =
      await import("../../online/benchmark/measurement/v3/native/variant.ts");
    const stock = prokbotSettings();
    assert.equal(stock.prokbotBuild?.variant, "original");
    assert.equal(
      stock.prokbotBuild?.manifestSha256,
      "83daf9024a6d5b8a655554f50ed6d82bcd2269ab42f3f40bd56d2b27dd89a3a9",
    );
    assert.equal(
      stock.prokbotBuild?.hostImageId,
      "sha256:a668932d2522f827248dbcab1038f0e0e7dc1133310ce2e10ec42f9c43ada84f",
    );
    const revised = prokbotSettings("native-budget-v1");
    assert.equal(revised.prokbotBuild?.variant, "native-budget-v1");
    assert.equal(
      revised.prokbotBuild?.manifestSha256,
      "934bec070dcfd2d62ef5eee09914f812386067b7ffeef927bf633d1000904f6a",
    );
    assert.equal(
      revised.prokbotBuild?.hostImageId,
      "sha256:2e0c06e342fb7a23991f16c48df0a71569cd9ec5812b7253924655aad452cbcd",
    );
    for (const { profile } of [stock, revised]) {
      assert.equal(profile.workPolicy, "off-v1");
      assert.equal(workEffort(profile), "none");
      assert.equal(profile.summaryThreshold, 87040);
      assert.deepEqual(
        profile.roles.map((r) => [r.role, r.effectiveWindow, r.outputTokens]),
        [
          ["main", 128000, 4096],
          ["summary", 128000, 4096],
          ["extraction", 128000, 4096],
          ["helper", 128000, 16000],
        ],
      );
    }
    const old = prokbotSettings("native-budget-v1", 100000);
    assert.equal(old.profile.summaryThreshold, 68000);
    assert.equal(old.profile.workPolicy, undefined);
    assert.equal(workEffort(old.profile), "low");
  },
);
