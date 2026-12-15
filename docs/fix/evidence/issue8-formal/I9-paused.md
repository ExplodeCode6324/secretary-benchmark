# #8 · I9 暂停后的预算核验 / Budget checks after PAUSED

[中文计划](../../fix_20261215_issue8_paused.md) · [English plan](../../fix_20261215_issue8_paused.en.md) · [索引 / Index](../../README.md)

2026-12-15 HKT · `codex/issue8-p9-feedback` → main · FIXTURE_ONLY

| 对象 / Item | 提交或摘要 / Commit or digest |
| --- | --- |
| 旧读取器 / Prior reader | `d8136e8af57e5a88a603115f548fe8a9d2540cd7` |
| 独立复核后的 R3 计划 / Reviewed R3 plan | `536fdb0a90717b6f1dc7cba1e9b0500a5e893fec` |
| 实施 / Implementation | `865f8a101d4a59050a2c7da1e7bbdfff3d6d536f` |
| C9 旧件 / Superseded C9 | `65dc3a30ca1bb414ebc761a50f1d68a8725dc94fef188a74ec34826e1fc8ddb1` |
| 加入 capture-budget-v1 的 nativeEvidence / Current evidence input | `9887a507dd6eb202ad68bbf27dc2c645552583024105c3b20cecf17947865904` |
| 仅替换地址的目录投影 / Catalog projection with only address replaced | `0c88310d4f53da5df5b51a5650d145689fb9b90134df82ce24e86575d37b3036` |

## 结论

1. 在旧版跟踪源码的独立副本中生成全新多次启动的 H2 合成封印，用不同的合成策略 ID 复现唯一阻断 `NATIVE/MALFORMED`。初次副本缺 SUT 导入，补齐只读依赖后复现。没有重开既有失败。新用例使用锁定 Core 真实空预算。单次换址、同址、重启前后连续暂停并回到原址、三次暂停直到 close 前四种情况均安全，绑定和已完成调用各 29，切面仍为 [0,0]，不满足压力要求。无暂停、正常和失败重试、导出重建及旧件拒绝均保留。
2. 正式 Secretary 配对的启动门槛已收紧。V/index.ts 在接纳 boot 前验证端点和完整五角色回读。F/secretary/capture-budget.ts 只镜像空请求初始档序列化，模型来自固定内置目录。F/capture.ts 关停时仅对当前端点的启动记录提交私有摘要。F/host/isolation.ts 将 H2 位置交给 F/secretary/capture-proof.ts，在已验证的启动区间内核快照、完成帧、阻断帧和请求槽。历史调用沿用原代次预算。F/secretary/index.ts 在清理和恢复两处复用该核验。清理时可尚无 exit，恢复时须有真实 PAUSED。缺失、借用、变更或 null 回执均不放行。封印保护主机观察，不从哈希反推地址。
3. 五角色的两组真实空预算 ID 和稳定投影与锁定生产者相符。main、task 模型各拒 41 个投影变异。按角色顺序拒绝 85、84、82、84、82 个重算 ID 的输入变异，共 417 个。保留有效 retry 和收窄输出。新封印反例覆盖 20 种策略、代次、快照或边界错误、三种恢复证明错位和两种帧错位。无 PAUSED 不得再次开启采集。恢复第一步即出现反馈阻断时，即使原生证据完整，同序号双快照仍触发 `FEEDBACK/FORMAL_ISOLATION_MEMBER_CONFLICT`，禁止继续。
4. 首轮反例用错误 count_source，在本地预算校验即被拒绝。改为匹配的估算与占用率变异后专测跨次漂移。父批合成标签的大写触发 FORMAL_HOST_LABEL，改用小写。新增模拟适配器断言触发 TS2775，补显式类型。补反馈用例时多余条件触发转换错误及 TS1005，移除重复条件。纠正后重测。初次类型检查中 npm 客户端发起公开版本检查，后续检查显式离线并关闭提示。无凭据、无模型或评分派发。

## Findings

1. A separate copy of the old tracked source reproduced the sole `NATIVE/MALFORMED` blocker with fresh synthetic H2 bytes and differing synthetic IDs. The first copy lacked SUT imports. Adding read-only dependencies allowed reproduction. Existing failures remain closed. Current fixtures use actual pinned Core empty budgets. Changed address, address reuse, pauses around scheduled restart returning to the original address, and three pauses through the boundary before close all passed isolation. Each had 29 bindings and 29 completed calls. Cuts remained [0,0], below the pressure requirement. No-pause, successful and failed retry, export reconstruction and legacy rejection controls remain.
2. The formal Secretary pair now has a stricter startup gate. V/index.ts validates the endpoint and all five role rows before accepting boot. F/secretary/capture-budget.ts mirrors only empty initial serialization against a fixed built-in catalog. F/capture.ts privately commits only the current endpoint's boots at shutdown. F/host/isolation.ts supplies H2 positions to F/secretary/capture-proof.ts to bind snapshots, completed and blocked frames and wire slots to their own generation. Historical calls keep their original budget. F/secretary/index.ts invokes the same check during cleanup and recovery. Cleanup may precede exit. Recovery needs an actual PAUSED exit. Missing, borrowed, changed and null receipts all block. Seals authenticate the host observation without recovering addresses from hashes.
3. Two sets of five actual IDs and stable projections matched the pinned producer. Main and task rejected 41 model mutations each. Rehashed input mutations rejected in role order were 85, 84, 82, 84 and 82, totaling 417. Valid retry and narrowed outputs remain supported. Resealed negatives cover 20 policy, generation, observation and boundary faults, three recovery mismatches and two stale frames. No new endpoint may open without PAUSED. Feedback on the first resumed step still fails with `FEEDBACK/FORMAL_ISOLATION_MEMBER_CONFLICT` for the two same-sequence snapshots despite complete native evidence.
4. The first cross-capture negative changed count_source and failed earlier at the local gate. Changing a consistent estimate and occupancy isolated the intended cross-capture drift. Uppercase synthetic parent labels triggered FORMAL_HOST_LABEL and were corrected to lowercase. A new adapter assertion needed an explicit type after TS2775. An extra branch in the added feedback fixture caused a transform error and TS1005, then was removed. Retests followed. Initial npm type checks triggered public client update checks. Later invocations explicitly set offline mode and disabled update notices. No credentials, model or judge dispatch.

## 本地检查 / Local checks

Node 22.22.0，独立 HOME、TMPDIR，空环境，目标和裁判双禁用。/ Node 22.22.0 with isolated HOME and TMPDIR, clean environment, both lanes disabled.

```sh
export npm_config_offline=true npm_config_update_notifier=false
export BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1
npm run check
node --import tsx --test --test-concurrency=1 test_case/offline/benchmark/measurement-formal-{capture-budget,feedback-isolation,feedback-parent,isolation,native-store}.test.ts
git diff --check d8136e8af57e5a88a603115f548fe8a9d2540cd7..865f8a101d4a59050a2c7da1e7bbdfff3d6d536f
```

定向串行 141/141，跳过 0，以上退出均为 0。独立投影工作包另测 capture-budget 和 block-adapter，26/26，含重叠的 5 项投影，使用模拟 worker、诊断和数据库及本地合成端点。三种启动失败均无已接受 boot、无投递、保留首错和 null 回执，未确认停域保留所有权。该次模拟适配器运行早于最后一项关停时初始记录与 boot 邻接校验，须在整体验收重测。/ The focused serial group passed 141/141 with zero skips. All commands above exited 0. The separate projection package ran capture-budget and block-adapter, 26/26 including the same five projection tests, with a mocked worker, diagnostics and database and a synthetic local endpoint. Three startup failures preserved first failure and null proof with no accepted boot or delivery. Unconfirmed shutdown retained ownership. This adapter run preceded the final initial-record adjacency check on close and needs integration retesting.

NOT_TESTED · 本包未跑真实 PG、Lima、原生控制器、既有证据回放、CI 或真实模型。128000、压力与评分门槛及恢复权不变。实施复核和 I9 集成另验。/ This package did not exercise real PG, Lima, native controllers, historical replay, CI or live models. The 128000 window, pressure and scoring thresholds and recovery permissions remain fixed. Implementation review and I9 integration are separate.
