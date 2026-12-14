# Secretary #125 E · 原版校准 / Original calibration

[Core 计划 §4 / Plan §4](https://github.com/ExplodeCode6324/Secretary/blob/6256e38329ea2eb474a1c5d2fa7a278972928f53/docs/fix/fix_20261213_issue125_integration.md) · [#7](../issue7-measurement/integration.md) · [配置与回执 / Configs and receipts](receipts.json) · [索引 / Index](../../README.md)

**共同窗口未证实。** 2026-12-13，在 100,000 下 Secretary 和 pi 完成长轨迹。原版 ProkBot 的非审批输出上限、维护提交和来源退出尚未证实。交 [#8](https://github.com/ExplodeCode6324/secretary-benchmark/issues/8) 时保留原版，预算修订另冻、另列。K 全程本地 scripted，真实服务、产品条件 D、正式题、排名、评分和部署均未测。

**No common window qualified.** On 2026-12-13 Secretary and pi completed the long trajectory at 100,000. Original ProkBot lacked verified non-review caps, maintenance commits and source exits. Keep this baseline for [#8](https://github.com/ExplodeCode6324/secretary-benchmark/issues/8) and freeze a revised arm separately. K used local scripted replies. Live serving, product condition D, formal suites, rankings, scoring and deployment remain untested.

## 版本与运行 / Versions and execution

- S `6256e38329ea2eb474a1c5d2fa7a278972928f53`, v2 `873b66f4b906ff53a62476ff5dd1466649c427f7`, recursive pi `16787ad5b2dc748047f314ca1bfe7708f30f54f3`. Node 22.22.0, PG18. Independent pi 0.87.0 + pi-hermes-memory 0.11.0. ProkBot `8c358bbc8922143f108d21d7a55dc94c40134ad1`, Host `d0a4baa`, [pins](../../../../test_case/online/benchmark/prokbot/pin.ts).
- Benchmark `8e2acce` → `cf2d8ac4375f5beabc85575edcf379f984564190` (recovery, calibration, dev) → `e7bb32abbb6448db42888b1c9a495795d80c1fd6` (readback assertion and tests, remaining runs and supplemental replay). 每批按回执的原提交重算，正文修订不改变测量树。Replay each run with its recorded commit. Documentation changes leave measured code intact.
- 先以 recovery 在 1/2 时协作停止，核对冻结、输入和首样本全部文件摘要后续跑。8 步各一对预留/完成，原封存不变。重复恢复拒绝 `V3_NOT_STOPPED`。只有 STOPPED 样本边界且余项未派发才可恢复。长轨迹分域逐条封存。12 批共 14 样本，11 批封存 13 样本、194/194 投递、473 请求，8 批 COMPLETE、3 批 INCOMPLETE（[X3 复验勘误](X3.md)，原文字记为 7 / 4）。导出与双禁派发重算逐字节一致。另 1 批中断。
- First stopped cooperatively at 1/2 in recovery. Verified unchanged freeze, inputs and all first-sample hashes, then resumed only unsent work. Eight steps each had one reservation and completion. A second resume returned `V3_NOT_STOPPED`. Resume only at STOPPED sample boundaries. Isolated long trajectories. Of 12 batches and 14 samples, 11 batches sealed 13 samples, 194/194 deliveries and 473 requests. Eight COMPLETE and three INCOMPLETE reports ([corrected by X3](X3.md) from 7 / 4 in the original text) matched byte for byte on export and disabled-dispatch replay. One batch interrupted.

## 窗口与压力 / Windows and pressure

| 系统 / Arm | 窗口 / Window | 阈值 / Threshold | 轨迹 / Load | 回执 / Delivered | 请求 / Calls | 处理步 / ms | 窗口 / Window | 压力、两点原文 / Pressure, raw at both probes |
| --- | ---: | --- | --- | ---: | ---: | --- | --- | --- |
| Secretary | 32768 | 0.60 / 0.80 | 4×32 | 10/10 | 22 | 1 / 97 | FEASIBLE | MET 4 of 6 cycles before exit, EXITED |
| Secretary | 64000 | 0.60 / 0.80 | 16×1000 | 22/22 | 70 | 1 / 290 | FEASIBLE | MET 16, EXITED |
| Secretary | 100000 | 0.60 / 0.80 | 16×1000 | 22/22 | 58 | 1 / 332 | FEASIBLE | MET 9, EXITED |
| pi | 32768 | 24000 | 4×32 | 10/10 | 11 | 2 / 2151 | FEASIBLE | 0 compactions, PRESENT |
| pi | 64000 | 43520 | 16×1000 | 10/22 partial | 14 | — | INTERRUPTED | 1 compaction, over budget |
| pi | 100000 | 68000 | 16×1000 | 22/22 | 35 | 2 / 2155 | FEASIBLE | 5 compactions, EXITED |
| ProkBot | 32768 | 24000 | single | 1/1 | 5 | 18 / 18512 | REJECTED | over budget |
| ProkBot | 64000 | 51000 | 16×1000 | 22/22 | 62 | 18 / 18520 | REJECTED | 17 summaries, UNRESOLVED |
| ProkBot | 100000 | 68000 | 16×1000 | 22/22 | 52 | 18 / 18545 | UNKNOWN | 7 summaries, UNRESOLVED |

- 长轨迹均为相同有意义的库存批次，摘要 `1b08505ae6c3969f00cd5fcac4b2def10dad2b5c164c06a5739cf328008224db`。完成的生命周期各同域重启一次，无自动重置。机会均在时限内，Secretary 积压 0。pi 和 ProkBot 压力归约为 UNADAPTED，积压未知。pi 100k 观察到 8 个 helper 开始。ProkBot 两档各轮摘要后两次内的 Main 可见合成摘要，但仅一次维护通知，未核实两次提交或来源边界。禁止推算成功率。
- Identical meaningful inventory batches on the long trajectory above. Each completed lifecycle restarted once in-domain without automatic resets. Opportunities stayed within limits, Secretary backlog zero. Native pressure is UNADAPTED and backlog unknown. pi 100k had eight helper starts. At both larger ProkBot windows a synthetic summary appeared within two subsequent Main calls after each summary. Only one maintenance notice per run. Two commits and source boundaries remain unverified. No success rates.
- pi 64k 第 12 次请求在一次自动压缩后仍需 56866，超过可用 55808。HTTP 422 `V3_SCRIPT_BUDGET_EXCEEDED` → `V3_WIRE_FAILURE`，11 个动作有成对记录，进程已停。保留未封存前缀，不续发，不合并。32k 短轨迹无足够压力，ProkBot 单条已超窗。
- After one automatic compaction pi 64k call 12 needed 56866 against 55808 usable. HTTP 422 led to the errors above. Eleven paired actions, process stopped. Keep the unsealed prefix separate without redispatch. Short pi 32k had insufficient pressure. ProkBot 32k exceeded capacity even on one delivery.

## 预算 / Budgets

目录 / Catalogue `deepseek/deepseek-flash` 1000000 / 384000. 逐角色计数、工具个数、输入范围、实际上限、缺失数和截止见 JSON。See JSON for role counts, tool counts, input ranges, observed caps, missing caps and cutoffs.

- Secretary 目标 0.30，安全 1024，Main/Task 工具 512，Main World 上限 6144，长轨迹实际余留 5793。常规 4096，摘要首轮 2048、重试上限 4096，辅助摘要/提取工具预留 0。三档 lifecycle 的 Core Main 估算峰值 / 可用依次 16021/27136、37966/58368、59752/94368。未观察到对齐。独立 default/strict 100k 各 7/7，20/19 请求，含 3/2 Task，权限继承、限制、自动判断、修正、去重和重启后继续均核对。strict 保留 WAIT_AUTH，未代批。
- Secretary target 0.30, safety 1024, Main/Task tool reserve 512, Main World bound 6144 with 5793 remaining under long load. Regular cap 4096, summary first 2048 and retry bound 4096, no separate auxiliary tool reserve. Core Main peak/usable values above increase by window. Alignment unobserved. Separate default/strict at 100k each delivered 7/7 in 20/19 calls including 3/2 Tasks. Verified inheritance, restrictions, automatic handling, correction, deduplication and continuation after restart. Strict kept WAIT_AUTH without an approval bypass.
- pi 每角色输出/安全各 4096，近期保留至多 min(20000, W/4)。两原生臂工具计入请求，无额外工具或 World 预留。ProkBot 额外安全为零，非审批 4096 仅为参照。三档共 119 次均未携带输出上限。审批路径 16000 本轮未触发。
- pi output and safety each 4096 per role, retention up to min(20000, W/4). Native tools count toward input, no extra tool or World margin. ProkBot has zero extra safety and a 4096 comparison value. All 119 requests lacked caps. The 16000 review path remained unexercised.

### ProkBot 原版 / Original

| 窗口 / Window | 首 Main / First | 35 tools | System | Host | Base | 正文 / Input | Main max | Summary max | Extraction max |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 32768 | 47498 | 24552 | 22436 | 460 | 35 | 15 | 47928 | 48082 | 539 |
| 64000 | 47507 | 24552 | 22431 | 460 | 35 | 29 | 66241 | 66274 | 70096 |
| 100000 | 47527 | 24552 | 22451 | 460 | 35 | 29 | 75548 | 75595 | 70110 |

- [脚本计数](../../../../test_case/online/benchmark/measurement/v3/runtime/script.ts)按完整 JSON 每 1024 个 JS 字符做 cl100k_base 估算，顺序去正文、其余用户消息、系统、工具计差。整串首请求估算 47297/47308/47328，真实模型模板与分词偏差未知。32k 首条正文仅 37 字符，系统 97652 字符，含对话、插件、权限、记忆、时程、协作和桌面说明。按英文数字小写连续六词核对，15293/16940 处可匹配固定 Host 或上游 host 模块，各工具说明均至少一处匹配，其余未归因。64k 提取单独超窗，无工具，69653 来自非系统消息。
- [Script](../../../../test_case/online/benchmark/measurement/v3/runtime/script.ts) estimates full JSON with cl100k_base in 1024 JS code-unit chunks. Deltas remove delivered text, other user messages, system and tools in order. Unchunked first estimates were 47297/47308/47328. Live template and tokenizer differences unknown. At 32k the delivery had 37 characters. System had 97652 covering conversation, plugins, permissions, memory, scheduling, collaboration and desktop. Of 16940 sliding six-word groups of lowercased ASCII letters and digits, 15293 matched the pinned Host or upstream host modules. Each tool description matched at least once. Remaining groups unattributed. At 64k extraction alone overflowed with no tools and 69653 from non-system messages.
- 上游 `host/runtime/context-policy.mjs` 允许 0–100000000 整数，正阈值须小于窗口。`model-policy.mjs` 未知时为 0/0，有目录容量时建议 75% 向下整千。32768/24000 是本基准显式默认。核对 profile 和实际 wire，`model-router.mjs` 生成推理选项，`model-session.mjs` 透传可选上限，`openai-chat.mjs` 无值时省略。未发现现成非审批配置。后续在原生路由显式设置、回读并核对各角色实际 wire，跨两次独立维护机会验证持久化和退出。
- Upstream context policy accepts integers 0–100000000 and a positive threshold below capacity. Unknown defaults to 0/0. Catalog recommendation rounds 75% down to thousands. This benchmark explicitly defaults to 32768/24000. The router supplies reasoning options, sessions forward optional limits and OpenAI chat omits absent caps. Found no supported non-review setting. Future work should configure and verify native caps on each wire role and observe persistence and exits across two independent maintenance opportunities.

## 历史与首错 / History and first failure

- 保留 #7 的 21/46。S 在 100k 重测同一 L.dev[0] 样本 `c1fed17e732a9bbfbd22913abd74674f40fa9645b02d2fb8dd60a0f37c38b634`，按序 45 条 HOST ENVIRONMENT imported_note + 1 问题，46/46。恢复另列 1/1。共 117 请求，10 个独立周期。问题时 36 条原文退出，首条正文在提问和重启后首请求均已退出。核对 45 个原件的接收、处理、日志、内容摘要及 PG 文档。8 个 Secretary 域各做逻辑备份、独立恢复、检查点和文档/切片摘要比对。保留部分维护与召回诊断不可用、截断记录。
- Preserve #7 at 21/46. S at 100k reused the above L.dev[0] with 45 ordered HOST ENVIRONMENT imported notes and one question, 46/46 plus one separate recovery delivery. 117 calls and ten distinct cycles. At question time 36 originals had exited. The first was absent at question and first post-restart request. Verified acceptance, handling, journal, content hashes and PG documents for all 45. Independently restored logical backups of eight Secretary domains and matched checkpoints, document and chunk hashes. Some maintenance and recall diagnostics unavailable or truncated.
- 首次 dev 报告仍为 INCOMPLETE，唯一阻断 `DEV_READBACK_INCOMPLETE`。原判据只接受完整读取。实际 Log 返回 sliced，偏移 0、长度 512、续读 512。仅修订离线断言，在双禁派发条件下按原清单及封存重放，核实同域重启、唯一命中、原事件引用、哈希、正文前缀及后续 Main 请求。仅回读项及其阻断变化，OBSERVED，零重投。脚本给定首条会话标识，未测试自主检索、完整读完或正确作答。
- Original dev report stays INCOMPLETE solely for `DEV_READBACK_INCOMPLETE`. Initial assertion expected a complete read. Log returned sliced, offset 0, length 512 and continuation 512. Only the replay assertion changed. Disabled dispatch, verified original manifest and seal, same-domain restart, unique hit, original event ref, hash, prefix and following Main request. Only readback and its blocker changed to OBSERVED and clear. Zero reissues. The script supplied the first session identifier. Autonomous lookup, reading to end and answer correctness remain untested.

## 复核 / Verification

`npm run check` 与下列定向测试。两版各 66 通过、13 条件跳过、0 失败，另独立 PG 恢复 1/1。初始脏树拒绝 V3_CLEAN_CHECKOUT_REQUIRED。禁派发重算按[手册](../../../measurement.md)。原版证据交 Core G 私下归档，专用 VM 已恢复停机。仅本地候选，在 S 可从批准远端取得前不得发布。

Both versions passed type checking and 66 focused tests with 13 gated skips and zero failures. Separate PG recovery passed 1/1. Dirty checkout rejected before execution. Follow the [manual](../../../measurement.en.md) for disabled replay. Private evidence goes to Core G. Dedicated VM restored stopped. Local candidate only pending S availability on an approved remote.

```sh
npm run check
LONGMEM_FROZEN_ROOT="$PWD/.local/benchmark/issue7-l/frozen" node --import tsx --test --test-concurrency=1 test_case/offline/benchmark/measurement-v3-{f,s,m,n,i,i-stop,l,r,readback}.test.ts
BENCHMARK_V3_S_RUNTIME=1 node --import tsx --test --test-name-pattern='S native independent PG resume' --test-concurrency=1 test_case/offline/benchmark/measurement-v3-s.test.ts
```
