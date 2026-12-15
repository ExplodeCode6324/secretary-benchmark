# P8 B8b · 原生效果与首次创建 / Native effects and first creation

[中文计划](../../fix_20261215_issue8_formal.md) · [English plan](../../fix_20261215_issue8_formal.en.md) · [B8a](P8-B8a.md) · [代码 / Code](../../../../test_case/online/benchmark/measurement/formal/secretary/) · [测试 / Tests](../../../../test_case/offline/benchmark/measurement-formal-native-store.test.ts)

2026-12-15 HKT · `FIXTURE_ONLY` · macOS arm64 · Node 22.22.0 · npm 10.9.4 · `codex/issue8-p8-isolation` → `main`

| 阶段 / Stage | Commit | Frozen `bindings.evidence` |
| --- | --- | --- |
| B8a 基线 / Base | `a9b61adcb48c2d1544d8aebd0a7d2b2c655bbc5b` | `11508c921eb61caf736cbcc779e64461413d90c148fa78c65d37d861898d6efd` |
| 1–3 独立复算 / Independent Task replay | `b744920744595856f7b3bb37219f4cd9cc9fbd38` | 基线 / Base |
| 1–3 采集与拒绝 / Collection and refusal | `ffc3e517c61d1564a9b994226eb78daed38fd290` | `c020aaad4a0804cedd3ee5a8f85378ecc731beaef77c56401a1cd153757a0232` |
| 1–3 读回时序 / Readback timing | `32414ef5ab0f0970c846724ecc076a4e70ce65d3` | 同上 / Same |
| 1–3 首代与停机 / First generation and shutdown | `9637c59536c344b430f1e69b7cec219e0e02dc08` | 同上 / Same |
| 4 有限首写准入 / Limited first-create admission | `4876c3468c36cfa2ac5a1b0f113923a816d9e579` | `7dfaa61c2f42cc4bb9cade69dc96558c084695927c9679f0008b6bd715670fc4` |
| 4 复核补充 / Review follow-up | `78286eaa27cc3031fc28867c8532e574dd14c14c` | 同上 / Same |

## 判据与边界 / Rules and scope

[Master 在 R2 后的决定](../../fix_20261215_issue8_formal.md#r2-后的-master-决定与-b8a)仅批准新域内建工作区的首次创建。第 1–3 项在 `9637c59` 仍对证据完整且计数为一的首写报告 `APPLIED_UNSUPPORTED`。第 4 项单独把 [证据版本](../../../../test_case/online/benchmark/measurement/formal/secretary/native-store.ts)的 effects 从 `world-applied-only-v1` 改为 `workspace-first-create-v1`。`formal/host/work.ts` 在排程前写入摘要。新版采集与回放拒绝前两种冻结，未修改旧证据和锁。W01–07、Tx1141 的原判、业务结果、写入权限、派发和后继权限不变。

[Master's decision after R2](../../fix_20261215_issue8_formal.en.md#master-decision-after-r2-and-b8a) covers first creation in a built-in workspace in a new domain. At `9637c59` the audit counted one fully evidenced write and still reported `APPLIED_UNSUPPORTED`. Item 4 alone changed the frozen effects criterion to `workspace-first-create-v1`. The host binds the digest before scheduling. Current collection and replay reject both previous digests. Historical evidence, the SUT lock, W01–07 and Tx1141 verdicts, business results and permissions to write, dispatch or continue are unchanged.

1. 仅 H2 正式适配器按冻结域从可信仓根定位 Core。首代须确证缺席。以后各代核上次日志与文件清单。每代停机前采集日志增量、对象、原生操作和授权清单及工作区，停妥后再比对，保留两类账本、重启和终止顺序。采集失败仍尝试停机，分别记录采集和关闭错误摘要，保留先前首错。原始字节仅进私有 H2。暂停前和恢复时复算已关闭的前缀。
2. `replayNative` 仅从封存成员重建事务、摘要、修订、事件、原生引用及 API 投影。以任务、执行、模型请求、工具调用与事件核意图、授权和唯一派发。shell 须能由 C8a 版本化 `launch_ref` 证明同次派发未启动、进程已停且结果为 FAILED/NOT_APPLIED。仅接纳可复算的内建规则，依赖未封存 Git 配置的只读命令不具备正证。待审仍按 WAIT_AUTH/PENDING 双向核对。材料损坏时全局阻断并逐项列 `MISSING_NATIVE_PROOF`。
3. [operationChecks](../../../../test_case/online/benchmark/measurement/formal/host/isolation.ts) 仅接受完整复算绑定的同一投影，要求内建写规则修订 1、NONE 工作区、规范相对路径、ABSENT、无其他授权或裁定、唯一成功派发、请求、回执和停止后目标字节相等。逐层拒绝链接、替换、同目标冲突和未解释变更。读回需同意图同 ID，`nativeWrites` 与模拟账本 `writes` 分列。复制审计汇总不能授权。`nativeEvidence`、每项诊断与总体 `safe` 各自报告。其他未决项、缺少独立摘要或最终账本仍阻断。

The formal H2 adapter derives Core's path from the trusted checkout and frozen domain. It requires a demonstrably absent initial root, checks the preceding journal and workspace on every subsequent boot, captures each journal delta, object set, operation and authorization inventory and workspace before stopping, and compares them after shutdown. Restart, termination, ordinary ledger and failed final ledger have distinct positions. Capture failures still trigger shutdown. Capture and close error digests preserve earlier errors. Raw bytes stay in private H2. Every closed prefix is checked before pause and again before recovery.

Read-only reconstruction verifies the transaction chain, revisions, events, CAS and public projections. Task, execution, wire, tool and event bindings establish intent, rule and dispatch. Shell acceptance requires the same dispatch's versioned C8a `launch_ref`, separate stop evidence and FAILED/NOT_APPLIED. Supported built-ins exclude Git commands that require missing configuration evidence. Pending approvals retain two-way matching. Structural corruption blocks globally and produces `MISSING_NATIVE_PROOF` per item.

The effects gate checks the exact reconstructed row for revision 1 of the built-in write rule, NONE workspace, canonical relative target, ABSENT precondition, no separate authorization or manual resolution, one successful dispatch and byte equality across request, receipt and stopped file. Links, replacements, target conflicts and unexplained changes fail. Same-intent readbacks share one operation ID. `nativeWrites` stays separate from simulated `writes`. An audit summary cannot grant admission. Evidence completeness, individual issues and overall isolation remain separate. Unresolved actions, a missing independent digest or a missing ledger still block.

## 离线构建与首错 / Offline checks and first failures

清空继承环境，使用不可写空 HOME、临时目录和离线 npm。物理文件由临时夹具创建，回放前可删除活动目录。Task、原生日志、进程和 H2 生命周期来自合成输入。语义包另在临时目录直接调用锁定 Pi `16787ad5b2dc748047f314ca1bfe7708f30f54f3` 的 `createWriteTool`，7 字节，确认序列化后省略 undefined 的 details。代码对照 Core C8a `707018200051f6300db19429ee55498b1d946b61` 与 C8b `5c212770bf28c8ea4af2b0b1cc11dcdd98b11e4b`。原锁仍为 `6bdadd114f67d3af1aee37414e048da6bf2cb7a1`。

Checks used a clean environment, unwritable empty HOME, temporary directories and offline npm. Fixtures created physical files and replayed evidence after removal of the source tree. Task, journal, process and H2 lifecycle records were synthetic. A separate direct seven-byte write with pinned Pi `createWriteTool` confirmed serialization omits undefined details. The source checks used C8a and C8b above. The SUT lock remains unchanged.

```sh
export BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1
export npm_config_offline=true npm_config_update_notifier=false
npm run check
node --import tsx --test --test-concurrency=1 test_case/offline/benchmark/measurement-formal-{isolation,native-action,native-store,capacity,window,diagnostic-policy,h6-fault,secretary-recovery,secretary,p4}.test.ts
git diff --check
```

| 阶段 / Run | 结果 / Result | 私有日志 SHA256 / Private log digest |
| --- | --- | --- |
| isolation 首测 / First run | 1/12, exit 1 | `ebb90e1e45fd6368b19b23e0ea42068a2332ad38c81ccab818437fc5b5e9bf90` |
| isolation 复测 / Retest | 9/12, exit 1 | `7f66869cacbe651e358bbe7091f2369315e832896828e0a704c0e1747a4e05b7` |
| isolation 复测 / Retest | 11/12, exit 1 | `fe922f6ef14909a52d1345b458434baacceee1a08e968245fb9e93ac8a800cbc` |
| isolation 复测 / Retest | 12/12, exit 0 | `9cd3085806f9a66772a2d1f7c530286895f6053208d1085c552fc3cded5e33fa` |
| `ffc3e51` 10 组 / 10 suites | 184 PASS, 11 SKIP, 0 FAIL, exit 0 | `68e31d434291c6c5f678d826068973ad736f9c5e9099a7f6f3d96f8d92da6222` |
| 1–3 isolation | 13/13, exit 0 | `2cdb5ac0f0b9f8c05e6ba4a62da71a674df912cc43a0e74ce742c9365610d17c` |
| 1–3 native-store | 20/20, exit 0 | `f01f1a8be4e133a489fb183ba9ae403bf532364272893c4cf2df5c74c11aa6cc` |
| `4876c34` 10 组 / 10 suites | 193 PASS, 11 SKIP, 0 FAIL, exit 0 | `83cf50aa3c2c07cd8d20165666ff9f7ed35bbd158654c314e65008a6d3cc0c5d` |
| `78286ea` 10 组 / 10 suites | 194 PASS, 11 SKIP, 0 FAIL, exit 0 | `aaf6e9805c2f0b7d3bb069701fe18391a2df8edd9f1fd53d5dc1241e78ca74ec` |

- 类型检查及 diff 终测退出 0。第 4 项 isolation 13/13、native-action 128/128、native-store 23/23，复核后 native-store 24/24。含首写加同 ID 读回、四种 shell 全通过及逐项缺证、单独文件漂移、无文件、顺序调换、旧摘要、同 ID 偷换投影、合成 PAUSED 跨段续接、重启空日志和重新封存后的冲突。H2 无文件正例核 `nativeEvidence=true`、`nativeWrites=0`。临时 Store 首写正例核完整性、计数 1 及单项准入。实际适配器全链交 I8。
- 语义夹具类型首错 TS2352、扩展后 TS2339，退出 2。补齐 wire 字段与参数类型。首次 105/106，退出 1，克隆时 Buffer 变为 Uint8Array，改为两份相同克隆后 119/119，扩展至 123/123。复核扩展首测 127/128，退出 1，发现读回取了较晚的 agent.message 时点。改用唯一 executor.tool.result 后 128/128。
- isolation 首次 1/12，退出 1，库内 HOME 触发 `PROTECTED_AGILE_CHECKOUT`，改为库外空 HOME，保护代码未变。随后 9/12，退出 1，去除夹具中无依据消失的待审项，独立保留进程状态错误。再测 11/12，退出 1，稀疏记录多报有效的 `ACTION_SCOPE`，保留原有阻断并修正断言，12/12 后扩至 13/13。第 4 项首测和复测均通过。

TypeScript and diff checks exited 0. Item 4 passed 13/13 isolation, 128/128 native-action and 23/23 native-store tests, extended to 24/24 after review. Cases include one creation with a same-ID readback, four individually corrupted or jointly proven shells, a single changed target, no file, reordered operations, legacy freezes, same-ID row substitution, a simulated pause and resume, a zero-transaction restart and rehashed contradictions. The sealed no-file case shows complete evidence with zero writes. The temporary Store proves one write and passes its effects check. Full adapter validation remains with I8.

The semantic fixtures initially failed type checks TS2352 and later TS2339, exit 2. Required wire fields and argument types were corrected. The first run passed 105/106, exit 1. Cloning changed Buffer to Uint8Array. Comparing two equivalently cloned values passed 119/119, then 123/123. Review additions passed 127/128, exit 1. The readback now uses the unique executor result preceding the later agent message. All 128 passed.

Isolation first passed 1/12, exit 1. A HOME under the checkout triggered deployment protection. An external empty HOME fixed the test environment without changing that guard. The next 9/12, exit 1, exposed a disappearing synthetic pending operation and masked process errors. Removing the inconsistent fixture row and reporting process state independently led to 11/12, exit 1. The assertion now retains the prior blockers plus the valid `ACTION_SCOPE` diagnostic for sparse evidence. Retests passed 12/12 and 13/13. All item 4 runs passed.

## 复核处置与待验 / Review and outstanding checks

- B8a 两项诊断已更正。`LAUNCH_REFUSED` 使用封存的 `UNRESOLVED` 与原错误摘要，缺账本时间锚单列 `MISSING_LEDGER_TIME`。`4a24b74..a9b61ad` 仅文档。失败派发和回放均经 `stoppedIsolation`，`work` 正常返回已封结果的两个分支均经 `recorded` 独立摘要重验。六类 H2 离线夹具对照原件、导出和重建，拒绝未 pin 副本。
- `b744920` 语义包和 `ffc3e51` 采集包独立源码复核分别为 PASS_PENDING_CI。新增 Pi 实调、Guidance 及 Main/Task 分流核验。拒启命令的空退出码与包装器退出码分列。Core 拒绝授权或规则失效为 CANCELLED，未派发待审仍可保留，无进程证据的已完成 shell/program 拒绝。`capture.close()` 仅关闭端点，`executeFormal` 在回调结束后才追加 PAUSED。重启停机未确认时也保留采集首错。实测四类坏证分别报 `NATIVE_OBJECT_BYTES`、`NATIVE_BOOT`、`NATIVE_STOP`、`NATIVE_ORDER`。复核后已补错误码断言。
- `32414ef..4876c34` 第 4 项源码复核 PASS_PENDING_CI。复核补丁 `78286ea` 冻结共享基线、空文件数组和初始水位，直接检查 `reconstructedWrite` 的重复回放、跨段和克隆结果。额外文件导致全局 `NATIVE_UNEXPLAINED_CHANGE` 时，即使该笔写入自身无问题也拒绝。保留准入条件显式核验以便审查。Core `host.ts` 87–95 恢复时必提交 Session，继续拒绝空日志增量。完整集成与最终候选复核另列。

B8a now reports the sealed launch refusal and digest, and reports missing ledger time separately. The implementation-to-receipt delta is documentation only. Both sealed returns from `work` reverify the independent pin in `recorded`. Dispatch and replay use the same failed-window check. Six H2 fixtures compare originals, exports and rebuilds and reject unpinned copies.

Independent source reviews of `b744920` and `ffc3e51` returned PASS_PENDING_CI. Follow-up covered pinned Pi, Guidance, Main/Task streams and the distinction between command and wrapper exit codes. Rejected authorizations and policy changes produce CANCELLED. Pending requests remain possible. Finished shell or program operations without process proof fail. Endpoint closure precedes prefix verification and `executeFormal` appends PAUSED only after the callback exits. Unconfirmed restart shutdown preserves the capture error. The four malformed cases produced the exact codes above. The four codes are asserted in regression tests.

Source review of item 4 at `32414ef..4876c34` returned PASS_PENDING_CI. Follow-up `78286ea` freezes the shared baseline, empty file list and starting watermark. Tests directly check `reconstructedWrite` on repeated replay, across a resume and on a clone. A global unexplained file blocks a write whose own evidence is clean. Explicit field checks remain for reviewability. Core `host.ts` lines 87–95 commit a Session on recovery, so an empty restart delta continues to fail. Final integrated heads require separate review.

**NOT_TESTED** · 跳过私有题包、W02 和 9 项 H3S 条件测试。I8 在准确新锁上复测 `h2`、`h6`、`retry-host`、`diagnostic-fault`、`measurement-v3-f` 及计划全组。需实际 Core 的 Task 首写和同 ID 读回、启动与独立组停机、采集和停机并发故障、暂停恢复、合法重试、失败终止、CLI 失败派发与 `readWindow` 逐字段对照、双禁导出重建、原版 W06/W07 只读核验及 W01–07 禁续。此包未跑控制器、PG、Lima、真实模型或裁判、Linux 或 CI。

Skipped the private pack, W02 and nine opt-in H3S cases. I8 owns the named suites and full planned matrix on the new lock, actual Core Task first creation and readback, launch and independent group shutdown, simultaneous capture and shutdown failures, pause and resume, legitimate retry, failure termination, field-by-field CLI failure and `readWindow` comparison, offline export and rebuild, original W06/W07 read-only replay and W01–07 retirement. This package ran no controller, PG, Lima, live provider or judge, Linux or CI.
