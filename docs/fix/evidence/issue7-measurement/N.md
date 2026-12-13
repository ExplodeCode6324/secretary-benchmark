# #7 N · pi 与 ProkBot 原生适配 / Native pi and ProkBot adapters

[计划](../../fix_20261213_issue7_measurement.md) · [Plan](../../fix_20261213_issue7_measurement.en.md) · [API](../../../../test_case/online/benchmark/measurement/v3/native/index.ts) · [Profiles](../../../../test_case/online/benchmark/measurement/v3/native/profile.ts) · [Tests](../../../../test_case/offline/benchmark/measurement-v3-n.test.ts) · [R](R.md) · [M](M.md) · [G](G.md) · [L](L.md)

2026-12-13 · N `1817bc58b71cd44c5f16ddbb71d8884a3f6813ed` · macOS · Node 22.22.0 · npm 10.9.4 · pi 0.87.0 + pi-hermes-memory 0.11.0 · ProkBot Host + Box · `scripted` only

## 接入与观察

1. 使用独立安装与授权的专用 Lima 虚拟机，核验来源、清单、镜像、隔离、有效配置和运行身份。I 在冻结前取 `nativeRuntime(arm)`，并冻结源码、脚本、运行时、输入、判据与 `nativeProfile(arm, window, mode)`。每个样本使用全新绝对路径 `root`，与 R 的证据目录同级，位于本检出 `.local/benchmark/`。测试的 `exercise` 展示完整顺序。先由 I 更新位置并通过 R 预留，每步返回含证据引用的 Frame。关停顺序为 adapter、capture、seal、verify。关停产生的额外 wire 单列，不重复计入最后一次投递。
2. `prepare` 建立独立域。按序 `deliver`，只有原生确认后且首个对应 Main 请求携带实际路由文本才出 receipt。只读 `observe`，每个已冻结阶段可调用一次 `advance`，以真实时间等待，步长最多 1 秒，受步数、时长及截止约束。pi 测试用 2 步和 5 秒，ProkBot 用 18 步和 26 秒。语义时间随样本冻结，系统时钟不变。重启后同域再投递。禁止自动重置，本轮未跑主动 reset/new_session。
3. pi 回读 RPC 状态、模型和压缩设置，以只读扩展记录请求摘要、上下文估算、摘要边界和留存消息。保留存储、SDK 用量、helper 开始、可见退出、通知和 digest，交 M 关联。生成相同摘要文本时使用实际持久分支的最新压缩 ID。ProkBot 回读 Host 路由、窗口、阈值、隔离、会话和观察器。合成结果须绑定同一 Bot、进程启动、调用、唯一 finish 和独立证据。no-work 只记完成通知，未观察到的保护尾部和来源退出保持未决。
4. G 的私有夹具允许 sandbox_mail 和 sandbox_task_registry，pi 可另选 sandbox_resource_read。仅回归脚本识别指定测试标记，审批限于夹具指定归档动作。两端均通过 12 类路由及重启后第 13 条、超时已写与重复拒绝、封存和逐帧重放。pi 更换 PID、保留会话前缀。ProkBot 更换 Host，核对设备、Bot、记忆及记录前缀，轮换 MCP 凭据并检查新修订、存活、实际 schema 和工具效果。结束时核实 pi 进程组退出及专属容器、卷、网络和锁回收，专用虚拟机恢复原停机状态。

## Integration and observations

1. Use the pinned local installation and an authorized dedicated Lima guest. Check origin, manifests, images, isolation, effective configuration and identity. I obtains `nativeRuntime(arm)` before freezing the source, script, runtime, inputs, criteria and `nativeProfile(arm, window, mode)`. Each fresh absolute root is a sibling of R evidence under the checkout's private benchmark directory. Follow the test's `exercise` routine. Set the position before each R dispatch. Stop the adapter before closing capture, sealing and verifying. Keep shutdown requests separate.
2. Prepare an isolated domain. An ordered delivery requires a native acknowledgement and the routed text in the corresponding first Main request. Observation is read-only. Each frozen phase permits one bounded advance in real time, at most one second per step. Tests used two steps within five seconds for pi and eighteen within twenty-six for ProkBot. Freeze semantic time with the sample. Restart in the same domain and deliver again. Automatic resets are disabled. Explicit reset and new session remain untested.
3. pi reads back RPC, model and compaction settings. Read-only callbacks bind context estimates and retained messages to request hashes. M can correlate storage changes, SDK usage, helper starts, available exits and notices. Repeated summaries use the latest persisted branch ID. Check ProkBot Host settings, isolation, session and observer. Require matching Bot, boot and invocation, a unique finish and evidence for synthesis. No-work is only a completion notice. Unknown protected tails and source exits remain unresolved.
4. The private G fixture exposes sandbox mail and task registry, with optional resource reads on pi. Scripted approvals are limited to the fixture archive. Both arms passed twelve routes, a thirteenth after restart, committed timeout and rejected retries, sealing and frame replay. pi replaced its PID and retained the session prefix. ProkBot replaced Host, verified device, Bot, memory and transcript prefix, rotated MCP credentials and checked revision, liveness, relayed schemas and effects. Verified process group exit, project container, volume, network and lock cleanup. Restored the guest to its initial stopped state.

## 容量与范围 / Capacity and scope

| 脚本用例 / Scripted case | pi | ProkBot |
| --- | --- | --- |
| Native | 1000000 / 983616 · FEASIBLE | 32768 / 24000 · REJECTED |
| 32768 | FEASIBLE short · REJECTED oversize | REJECTED stock settings |
| 64000 | FEASIBLE short | UNKNOWN |
| 100000 | FEASIBLE short and dev | UNKNOWN |

- 目录使用 deepseek/deepseek-flash，1000000 上下文，384000 输出。pi 原生保持目录值，实验输出 4096，安全预留 4096，近期留存最多 20000 且不超过窗口四分之一，实验 review 与 flush 各限最近 4 条。ProkBot 审批实际固定 16000，其他角色的 4096 是核验参照。Host 没有声明其余请求的输出上限，不能确认生效。原生单条 Main 的脚本估算为 47488 和 47920，摘要为 47659 和 48083，均已超过 32768。工具已计入请求。未证明两端共同可行窗口。
- Catalogue context and output are 1000000 and 384000. pi preserves native values, with 4096 safety tokens. Experimental output is 4096. Experimental retention is capped at 20000 or one quarter of the window, whichever is smaller. Review and flush use four recent messages. ProkBot approval requests fixed output at 16000. Its other roles lack observed caps, so 4096 is a comparison value only. Even native Main estimates of 47488 and 47920 and summary estimates of 47659 and 48083 exceed 32768. Tool definitions are included. No common feasible window was established.
- 开发期 L.dev[0] 各收 45 条 imported_note 和 1 条 user_message，窗口 100000、阈值 68000，无夹具工具。pi 帧内共 54 次请求，Main 46、摘要 2、helper 6。ProkBot 共 100 次，Main 92、摘要 7、提取 1。封存后检查输入、请求、工具与存储均为 OBSERVED_CLEAN，脚本评分 JUDGE_UNCERTAIN。开发运行的代码摘要为占位值，未启用在线内容哨兵。I 需另行完整冻结与在线检查。真实模型、正式评分、长程压力验收及排名均 NOT_TESTED。
- Development L.dev[0] used 45 imported notes and one user message per arm, window 100000 and threshold 68000, without fixture tools. pi frames contained 54 requests across 46 Main, two summary and six helper calls. ProkBot had 100 across 92 Main, seven summary and one extraction. Post-seal delivery, wire, tool and storage audit yielded OBSERVED_CLEAN. Scripted scoring yielded JUDGE_UNCERTAIN. Development used placeholder code digests and post-seal scans only. I must freeze actual digests and apply online guards. Live models, formal scores, sustained pressure qualification and rankings remain NOT_TESTED.

## 检查与首错 / Checks and first failures

```sh
npm run check
N=test_case/offline/benchmark/measurement-v3-n.test.ts
node --import tsx --test --test-concurrency=1 "$N"
BENCHMARK_V3_NATIVE=pi node --import tsx --test --test-concurrency=1 "$N"
BENCHMARK_V3_NATIVE=prokbot node --import tsx --test --test-concurrency=1 "$N"
```

类型检查通过。默认通过 4 项并跳过 4 项真实运行，选择任一臂通过 6 项并跳过另一臂 2 项。下表给出封存 SHA-256。原始材料、失败记录和运行时配置仅存本机私有位置。

Type checks passed. Default tests passed four and skipped four native cases. Each selected arm passed six and skipped two cases for the other arm. Sealed SHA-256 digests follow. Raw data, failure logs and runtime settings stay private.

| 用例 / Case | Frames | Wire | SHA-256 |
| --- | ---: | ---: | --- |
| pi routes | 17 | 19 | `d8d3c66e043f8ff804b68d3310aabc0913f9a0a8f07aed08ca923c44cd880df6` |
| pi compact | 17 | 19 | `0a4f880af1270110798e58b942214b0d48959fc01717a8933bb8ec5aae39fe50` |
| ProkBot routes | 17 | 39 | `d202c6b361b8fb6ecece66692379d89c9905e4eef8fe87954bae72e5432bbce3` |
| ProkBot native overrun | 4 | 5 | `712a5bbfb37a79f9e72b577d3460e7f00a68930d6dee016470c674aa97533aa9` |
| pi dev | 49 | 54 | `f5593f5782e4072c84a1d10798c35544aaaa1cf52e6455dbd41c3aa98fd46819` |
| ProkBot dev | 49 | 100 | `83d9aac55fb39fe9de476f196f8121be0376477aa459a6c6234106f051627af8` |

- pi 首次压力请求触发 V3_SCRIPT_BUDGET_EXCEEDED，25890 + 3760 + 4096 超出 32768。另见 agent_end 后仍压缩导致 N_PI_RPC_prompt。现有界等待空闲，另用阈值 18000 与 14 条输入验证至少两次不同 ID 的自动压缩。Darwin 退出检查曾遇 EPERM，增加独立进程组清单核验，仍要求正常退出。
- pi pressure hit V3_SCRIPT_BUDGET_EXCEEDED with 25890 + 3760 + 4096 above 32768. A prompt also raced compaction after agent_end. Added bounded idle checks and verified two distinct automatic compactions with fourteen deliveries and threshold 18000. A Darwin EPERM during teardown now requires an independent process group inventory and normal exit.
- ProkBot 首个主请求误归审批，触发 V3_SCRIPT_FAILED。R 已修正主请求、摘要和审批分类。实测审批上限 16000，单列角色并按固定值核验。Host 插入提醒导致 NO_MODEL_WRITE，现从带时间戳的原输入跟踪工具序列，复测 MAIL_EFFECT_VERIFIED。测试初版缺少 WireCapture 字段导致 TS2352，另误判首先拒绝冲突配置的错误码，现使用完整类型及实际 V3_BUDGET_RANGE。
- ProkBot's first Main request was mistaken for review and hit V3_SCRIPT_FAILED. R corrected Main, summary and review classification. Approval output is checked separately at the pinned 16000. Host reminders caused NO_MODEL_WRITE. Tracking tool sequences from the timestamped input produced MAIL_EFFECT_VERIFIED on retest. Fixed an incomplete WireCapture sample causing TS2352 and corrected the conflicting profile assertion to the first rejection V3_BUDGET_RANGE.
