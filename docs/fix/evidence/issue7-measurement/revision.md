# #7 · R1 C1 截停后的容量判定 / Capacity after a stopped dev sample

[计划 / Plan](../../fix_20261213_issue7_measurement.md) · [原始回执 / Original receipts](integration.md) · [报告 / Report](../../../../test_case/online/benchmark/measurement/v3/report.ts) · [回放测试 / Replay tests](../../../../test_case/offline/benchmark/measurement-v3-i-stop.test.ts)

2026-12-13 · R1 `0796cb985a58d032beeb0a189e6fce498ae7d67c` · C1 `508c30d252945002c58315843e2eff153be23081` → main

## 改动与首错 / Change and first failures

旧判定在非容量原因截停后仍检查已投递的前缀，可能高估未完成轨迹的可行性。现在先根据最后一帧验证截停回执，再保留原始原因判定窗口。只有未截停的样本才调用对应适配器的窗口检查。没有改动投递、预算、封存格式或历史证据。

The previous report could qualify a partial workload by checking only the prefix after a non-capacity stop. Replay now uses the verified stop reason for the window decision. Only samples without a stop use the adapter window checks. Dispatch, budgets, seal format and historical evidence are unchanged.

| 真实封存回放的合成控制 / Synthetic observations in real seals | 修订前 / Before | 修订后 / After |
| --- | --- | --- |
| pi · DEV_INPUT_UNVERIFIED | FEASIBLE · N_OBSERVED_SCRIPTED_ROLES | UNKNOWN · DEV_INPUT_UNVERIFIED |
| Secretary · RECOVERY_BLOCKED | UNKNOWN · S_UNVERIFIED_REQUEST_OR_READBACK | UNKNOWN · RECOVERY_BLOCKED |
| Secretary · CAPACITY_BLOCKED | REJECTED · CAPACITY_BLOCKED | REJECTED · CAPACITY_BLOCKED |
| 末帧恢复阻断，回执声称容量阻断 / Recovery frame with a capacity claim | V3_UNVERIFIED_DEV_STOP | V3_UNVERIFIED_DEV_STOP |

先写测试复现，首轮 2/4 失败。新增测试通过 R 的独立临时目录、派发预留、检查点和封存进入 replaySample。pi 的 Main 和 helper 前缀单独判断可行。三个有效截停用例分别与三臂同窗可行的对照组合，均从共同窗口排除该值。最后一项在窗口归约前被拒绝。修订后本包 10/10 通过，含新增 4 项。类型、格式和差异检查通过。

The initial run reproduced two failures in four new cases. Each case writes a fresh R chain with reservations and checkpoints, seals it and calls replaySample. The pi Main and helper prefix qualifies in isolation. Each of the three verified stops removes that window from an otherwise feasible three-arm intersection. An inconsistent receipt fails before window reduction. All 10 I tests passed after the fix, including the four new cases. Type, formatting and whitespace checks passed.

- Initial TAP SHA-256 `2ef73114511b64ef102aa4988e8d56a86c4123a24c059b4957a3005007a82315`
- Retest TAP SHA-256 `1bc753d98187975fd6b2e06f9a24994ca29609c97abd47b39fbe5efd36f404e2`

## 命令 / Commands

```sh
export BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1
T=test_case/offline/benchmark
V=test_case/online/benchmark/measurement/v3
node --import tsx --test --test-concurrency=1 "$T"/measurement-v3-i-stop.test.ts
node --import tsx --test --test-concurrency=1 "$T"/measurement-v3-i{,-stop}.test.ts
npm run check
node_modules/.bin/prettier --check "$V/report.ts" "$T/measurement-v3-i-stop.test.ts"
git diff --cached --check -- "$V/report.ts" "$T/measurement-v3-i-stop.test.ts"
npm run --silent benchmark -- measure-v3 report --bundle "$BUNDLE" --sha256 "$HASH"
```

最后一条对 [四个原始回执](integration.md) 分别执行，HASH 取对应的外层清单 SHA-256。核对原运行与导出包的清单、报告摘要和实际报告字节，另核对命令的结果、返回码和摘要对象。日志和首错仅保存在新增私有目录。本轮没有启动目标、裁判或重新派发历史样本。

Run the last command for each of the four original bundles with its independent manifest SHA-256. Compare the source and exported manifests, report hashes and report bytes. Check the returned summary, status and exit code. Logs and first failures remain in a new private directory. No targets or judges started and no historical samples were dispatched.

| 原运行 / Original | Exit | Status | report.json SHA-256 |
| --- | ---: | --- | --- |
| 18df0cf S capacity | 1 | INCOMPLETE | `0dc579fd6de23606f1f3c38f1f55b63fd3362074f4845283cc453af077b16b34` |
| 811d34b three arms | 1 | INCOMPLETE | `f6c1e44c25b101549e864a056c127a5900e6617acca6aecac11fd6eafee9b977` |
| 811d34b recovery | 0 | COMPLETE | `ced5794390f4f57c458c675596545cb91743ed6d7f22c59730128d3832c18499` |
| 18df0cf S native dev | 0 | COMPLETE | `d6979545cdefa743caec532c5c3b90e636402f7c128fe26aa2c6c776caceb0d1` |

4/4 逐字节一致，保留两项 INCOMPLETE 和两项 COMPLETE。核对日志摘要如下。

All four replayed reports matched byte for byte. Both incomplete outcomes and both complete outcomes were preserved.

Replay log SHA-256 `cbede6a6dd15ff40f6b65731f84bae71dc4e9d09b456ffa98269bc5e25e6348c`
