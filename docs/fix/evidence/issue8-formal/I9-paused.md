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

## 实施复核 R1 · 首个动作之前 / Implementation R1 · Before the first action

独立复核 `865f8a1` 为 CHANGES_REQUIRED。游标 0 的 PAUSED 确实可达。F/run.ts:349 写入 start，F/journal.ts:544–553 允许对 ACTIVE 停止。F/secretary/index.ts:238–260 在首个 open 预留前检查停止请求。F/run.ts:283 的第二次检查也可在 RESERVED 前抛出 FORMAL_STOP_REQUESTED。正常退出和可恢复停止都可以写 PAUSED。此前启动读取器会要求尚不存在的 boot，阻断这个合法恢复。

增量只认可首次建域前的完整空前缀，可重复。严格顺序为 start、端点 open、无调用的 endpoint-stopped、端点 closed、PAUSED。清理时只读前四项，恢复时第五项不可缺。端点把真实 H2 启动序号、freeze、domain 和空 boots 数组绑定到原版 capture-budget-v1。仍拒绝 null、旧版、不符作用域、额外成员、缺停机和已建域后的空轮次。首次建域仍要求目录不存在。停机和账本按已验证的真实域开启次数核算，后续有域回执按真实序号核对。空暂停不算压力、模型调用、原生代次或预检所需的中途干预。ProkBot 单次空暂停边界不变。

Independent review of `865f8a1` returned CHANGES_REQUIRED. Cursor-zero PAUSED is reachable. F/run.ts:349 appends start. F/journal.ts:544–553 accepts a stop while ACTIVE. F/secretary/index.ts:238–260 checks it before open. The second guard at F/run.ts:283 can also throw FORMAL_STOP_REQUESTED before RESERVED. Both normal return and clean stop can write PAUSED. The first candidate would have demanded a nonexistent boot on recovery.

The revision accepts repeated exact empty prefixes only before the first domain. Each has start, endpoint open, a stopped receipt with no calls, endpoint closed and PAUSED. Cleanup checks the first four. Recovery requires all five. The same capture-budget-v1 binds the actual H2 start ordinal, freeze, domain and empty boots list. Null, legacy, scoped, extra, unclosed and later empty epochs remain blocked. First domain creation still requires an absent directory. Native stops and ledgers count authenticated domain opens. Later receipts use real H2 ordinals. Empty pauses earn no pressure, call, generation or mid-run preflight credit. ProkBot retains its single preboot boundary.

- V/index.ts 保留端点来源断言，新增反例改用另一地址实际计算的预算。F/run.ts:199–207 的 run.refs 是 h.refs 的结构化副本，采集端顺序和起始序号相同。F/schedule/batch.ts:374–388 的当前排程才指定 pairPolicy。新增前缀检查只用于该路径，inspectIsolation 原有 pair 范围不变。生产帧形状留给新冻结的原生集成复核。
- V/index.ts retains the endpoint-source assertion. Its negative now computes the actual budget at another address. F/run.ts:199–207 returns a structured clone of h.refs, preserving order and starting ordinal. F/schedule/batch.ts:374–388 specifies pairPolicy for current schedules. The additional prefix check applies only to that path. Existing pair scope in inspectIsolation remains. Native frame shape awaits fresh integration.

## 实施复核 R2 / Implementation R2

`bf0f197bea7a7ad614659a385e2c3ef3941fb675` · Claude Code · PASS_PENDING_CI

R2 只复审 R1 的游标 0 阻断及相关变更，依据源码与差异，未独立运行测试。对照 `d8136e8` 的 F/secretary/index.ts:78–79、168，非配对路径在游标 0 时仍需通过同一目录不存在检查。F/host/gate.ts:145–171 只统计中途暂停。未认领的 native-initial 使空前缀失效。真实采集器时序仍待集成。W01–08 保持封停。

R2 reviewed the cursor-zero blocker and related changes from source and diffs only. The reviewer did not run tests. As in F/secretary/index.ts:78–79 and 168 of `d8136e8`, non-pair recovery at cursor zero still requires an absent domain directory. F/host/gate.ts:145–171 counts only mid-run pauses. An orphan native-initial invalidates the empty prefix. Real collector timing awaits integration. W01–08 remain retired.

```sh
npm run check
node --import tsx --test --test-concurrency=1 test_case/offline/benchmark/measurement-formal-block-adapter.test.ts
node --import tsx --test --test-concurrency=1 test_case/offline/benchmark/measurement-formal-isolation.test.ts
node --import tsx --test --test-concurrency=1 --test-name-pattern='I9 (preboot|only completed|sealed)|sealed blocked adapter' test_case/offline/benchmark/measurement-formal-{block-adapter,isolation}.test.ts
git diff --check b53bfa938678a26d790ce77bdb5ff5875cebf415..bf0f197bea7a7ad614659a385e2c3ef3941fb675
```

沿用上面的离线环境。模拟适配器 22/22，隔离 17/17，补强无作用域检查后重跑相关用例 25/25，均无跳过。两次类型检查、差异检查均通过。真实 stopFormal 连续两次暂停模拟适配器。已有目录被拒，头部不变。移除测试空目录后恢复到启动预算校验，错误预算被拒，回执为 null。合成封印覆盖游标 [0,0,16]，恢复后绑定与完成调用各 29。独立源码副本仅调整合成器以重复同一正游标，[0,0,16,16] 的封印及导出回放也通过。未运行真实模型、PG、Lima 或原生设施。

Same offline environment. Mock adapter 22/22 and isolation 17/17 passed. After tightening unscoped checks the related subset passed 25/25. No skips. Both type checks and the diff check passed. Real stopFormal paused the mock adapter twice. A preexisting directory was rejected without moving the head. With the empty test directory removed, recovery reached boot and rejected the bad budget with a null receipt. The sealed [0,0,16] case bound and completed 29 calls. In a separate source copy only the fixture was changed to repeat a positive cursor. Sealed [0,0,16,16] and export replay also passed. No real models, PG, Lima or native facilities were exercised.

## 128000 执行交接 / Execution handoff

修订头 `e1b5382c4f2d247690c2591b1f822133f5245361` 仅复跑已启动的压力对照。S 从同域暂停恢复，越过 `d8136e8` 的封存拒绝并完成 34/34 动作。其余七组未复跑。此记录只确认达到该边界，压力、配对、双禁复算和停域以独立最终验收为准。保留原判和未测项。200000 D9 结果另见[主记录](../../fix_20261215_issue8_feedback.md)。

The revised `e1b5382c4f2d247690c2591b1f822133f5245361` head reran only the already started pressure control. S resumed in the same domain, cleared the seal blocker from `d8136e8` and completed 34/34 actions. The other seven groups were not rerun. This records the observed milestone. Pressure, pairing, replay with both lanes disabled and shutdown are subject to independent final acceptance. The original verdict and untested items stand. See the [main record](../../fix_20261215_issue8_feedback.en.md) for D9 at 200000.
