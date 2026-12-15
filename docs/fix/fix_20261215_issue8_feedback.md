# #8 × Core #125 · P9 内部反馈受阻时的取证和封停

2026-12-15 HKT · [English](fix_20261215_issue8_feedback.en.md) · [索引](README.md) · [#8](https://github.com/ExplodeCode6324/secretary-benchmark/issues/8) · [P7 诊断合同](fix_20261214_issue8_formal.md#b7--诊断入口隔离与计量) · [P8](fix_20261215_issue8_formal.md) · [手册](../formal.md)

**R2 计划复核 PASS_PENDING_CI。第 7–9 节记录 A9、B9 和 C9 的离线实施。第 10 节记录 I9 修复前的集成证据。第 11 节记录 D9 冷测及集成验收范围。** 在 benchmark 内拆开阻断时取证、原动作重试资格和终态隔离，再用正常入口做无凭据回环。缺首读可以修，已处理的输入不能重发，Core 容量保护和来源覆盖要求继续有效。即使新证据能证明影响已封闭，严格 W 仍失败。新安全分类的启用单列于 C9。按证据关系判定，禁止依赖批名、动作序号、固定计数、特定文本或机器路径。

`codex/issue8-p9-feedback` 从 [#16](https://github.com/ExplodeCode6324/secretary-benchmark/pull/16) 合入的 `main@f5d2bece699f07ad45f027682f4530720078eab7` 建立，目标 main。与 W08 的 `e2a31677df5492fe42665d407b73538d5d5f3376` 同树。以下 P9 历史基线原样保留 [Core #193](https://github.com/ExplodeCode6324/Secretary/pull/193) 执行锁 `0cf1b6f703485298998689cb74fd36e6f7c4058a`、递归 Pi `16787ad5b2dc748047f314ca1bfe7708f30f54f3`、v2、七档与原模拟 cold。行号相对上述基线的 [measurement](../../test_case/online/benchmark/measurement/) 和 [Core 源码](https://github.com/ExplodeCode6324/Secretary/tree/0cf1b6f703485298998689cb74fd36e6f7c4058a/src/pi_secretary/src)。

R1 本机 Claude Code 对 `9eb3d8b73d437ba2512a61a9b21770ad16747856` 的脱敏片段复核为 CHANGES_REQUIRED。R2 第 3 节处理 B1 字节合同和 B2 停机窗口。按源码更正 timer 和早停位置两项推断。第 4–6 节补齐组帧顺序、版本反例、脚本计量、测试图与串行验收。

## 1 · 事件顺序和仍在的阻断

下列实测数字取自 W08 调度和独立复验的脱敏汇总。本轮对照源码，未读取运行域或重跑。保持 W01–08 封停，W08 为 INCOMPLETE、resumable=false、isolation.safe=false，无 SELECTED 和诊断父批。原版 P 缺 cap、预留前拒发。修订 P 未启。S 完成 15/34，第 16 动作 UNKNOWN，投递及处理各 14/29，绑定 13/29，双证 12/29。81 笔 HTTP 200 含完整帧 76 和失败帧 5，网络未决 0，返回版本 UNKNOWN。正式执行及评分每臂各 0/108，可判各 0/405，未测，无排名。

1. Core 先报告摘要 `SUMMARY_INVALID_CONSTRAINT_ADDITION`。纠错已记录，维护与作业两个时点均晚于停止，未见新摘要，单因关系未证。原 MASTER 已处理，三次 Main、对齐及 Task 已发送，执行成功。独立 SCHEDULER 输入领取后，反馈 Main 本地拒发。按 `budget.ts:293–302,397–438,459–528`，上次 Main 用 usage 推估，本次未校准 provider 回退，114395 + 30 + 256 + 36 × 32 + 5793 = 121626，含 World。128000 − 8192 − 4096 − 6400 = 109312，超 12314。这是本地估算。无第 82 笔实发，无上游超窗证据。原资格、启动及 +5000 ms 本次未测。
2. `v3/secretary/index.ts:1125–1160,913–971,1082–1097` 的 deliver 在 work 结束后写 delivery，再 observe 和 recoverBlocked。block、block-frame 后，stable 把传输闭合、无 receipt、无本步 Main 绑在首读之前。H2 #695 已有 receipt 与三次 Main，各自足以拒绝。#696 `FORMAL_SECRETARY_NATIVE_UNKNOWN`、#697 `FORMAL_SECRETARY_CAPACITY_BLOCKED`、#698 UNKNOWN。不能反推每个瞬时条件的求值结果。未证原生读取失败。#702 有 final-native，active、unresolved 均零，四次 world.change 应用，无 shell 或 file.write。缺首读同时触发 `formal/host/isolation.ts:753,1406` 的 RETRY/MISSING_NATIVE_FIRST 与 FINAL_NATIVE/MEMBER（均带 FORMAL_ISOLATION_ 前缀），末读不能代填。
3. **只前移首读仍不足。** `index.ts:298–313,651–717,774–869` 在 delivery 前按请求记录 request-memory，在组帧时按 Main wire 序插入这些引用。实际含 Main 的 frame.evidence 无法等于 `isolation.ts:830` 的 delivery 后连续切片。848 要求无 receipt，874–906 要求原输入在 backlog，949 排除本步 Main。`opportunity.ts:17–95` 仍要求原 ID 和 producer，换成反馈会破坏因果。1006–1028 只认可有 active 或 unresolved 的特定原生拒绝，且 RETRY 仍阻断。不能删除这些守卫或把所有 PENDING、UNKNOWN 当作已隔离。
4. **完整执行仍有独立门槛。** 首切面在动作 14 固定为 8/12，次段当前 0/12。按 `formal/schedule/workload.ts:85–116`、`formal/secretary/lifecycle.ts:76–165` 仅取截至切面的帧。即使后续补齐动作，首段不满仍会触发 `formal/host/audit.ts:416–443` 的 SECRETARY_PRESSURE。`window.ts:300–361,474–488` 对非完整臂立即停止，完整臂仍须真实且无 issues。两种情况都不选窗。摘要、退出、Darwin 进程探测、历史清单超时和记忆性能另列，不据本批推断已修。

## 2 · 状态表和政策界限

| 输入与边界 | 当前 | A9、B9 后 | C9 实施后 |
| --- | --- | --- | --- |
| 无本步 Main 或帧回执，原输入仍待处理，全部原生资格成立 | 原机会一次 | 同前。只走旧退避、重验、启动和恢复 | 同前 |
| 原路径 active、未决或进程未停，原生与快照、首错和停域可证 | REFUSED / INELIGIBLE | 原 RETRY、FINAL_NATIVE、EFFECTS 各自阻断，retry 为空 | 同前 |
| 已有 Main、已有帧回执或原输入处理过，任一成立 | 可在首读前中断 | 稳定时先取证。原动作禁止重试。证据不足、状态不符或非下行形态均阻断 | 同前 |
| 原输入已处理，已发调用全闭合，绑定到本步 Task 唯一 RESULT 反馈的新 Main 首发前拒绝，且满足第 4 节全项 | 首读缺失或旧读者拒绝 | 单列可证的内部终止，原动作重试不适用，retry 为空。政策未启用时仍阻断 | 仅新冻结范围可判隔离成立。动作仍 UNKNOWN，永久封停，严格失败 |
| H2 或传输不稳、读取失败、首读丢失、矛盾、停域或外效不明 | 阻断 | 区分阶段与原因，缺证或冲突保持 UNVERIFIED，不推测未产生 | 同前 |
| 已有合法恢复，或合格实启后仍失败 | 复核成功链或 STILL_BLOCKED | 保留原完整证明，后者所有其余项通过才可隔离 | 同前 |

[P7 B7.2–5](fix_20261214_issue8_formal.md#b7--诊断入口隔离与计量) 允许已证交付、仅内部结果未知、全部影响永久封闭的失败域保留 UNKNOWN，显式诊断只接独立未发槽。P8 [B8a](evidence/issue8-formal/P8-B8a.md) 明定资格拒绝仍阻断。前者是终态隔离的依据，后者约束原输入重试。`isolation.ts:1092–1178,1592–1747` 的完整失败重试是已有例子，不能拿它的资格和时钟证明反馈失败。P9 需要独立的封停证据类型，不能从错误字符串、字段缺失、停机、HTTP 成功或 owner 清零直接放行。

## 3 · A9 采集和原动作资格

范围为 `v3/secretary/{index,native,opportunity,worker}.ts` 及局部纯函数，保持 `formal/run.ts:94–179,268–299` 的 H2 首错、冻结与派发纪律。验收从 `formal/secretary/index.ts:180–305` 正常入口进入。保留非正式路径、定时器及非 deliver 的既有阻断。

- 先固定本动作、输入、snapshot、block 和 block-frame。分别判断能否稳定读取与能否重试。沿用 H2 verify、租约与当前冻结，核存活 worker、未取消、无并发命令、无待定或失败传输、完整预留和捕获一一闭合、无未绑定宿主效果。读前后比对 H2 头及归属、动作、owner、generation、实例、session、cursor、进程、捕获与账本。比较跨 await 的独立快照，禁止引用同一可变对象。保护失效立即停，不等待凑稳定性，不把新增活动归成反馈。
- 在稳定边界恰一次 `child.call("blocked")`，沿用超时和 `worker.ts:164–199` 的只读分支、`native.ts:31–100`。读取不触发 settle、pump、发送、维护、Task、模型、计时重试或投递。核证一致才落本步唯一 native-first。区分不能采、已发起但失败、读后漂移和记录缺失。H2 可写时按下列分支合同记录，不破坏旧链顺序。原 H2 已有首错时禁止覆盖。
- 本步有任何 Main、帧回执、已处理或原输入不再待处理时，**在原资格前终止**。区分明确已发生与无法证明。保留各拒绝原因，记录原 delivery 身份、阻断与观察水位及对应阶段。原动作和新反馈均不在该分支执行。不得调 awaitRetry、checkRetry、work("retry")、等待到期或产生 backoff、retry wait、native-timing、native-result、recovery、formal.route。delivery 确认与 frame.receipt 不混用，后者也不等同正式 BOUND。
- 仅原 pre-Main 条件齐备，才进入原 eligibility、awaitRetry 和 `index.ts:972–1081`。保留启动前后原稳定性复核、唯一作业和原 backlog、300 秒原排期、含 +5000 ms 的实启界限、总截止、finally 计时、唯一后继及 `formal/host/recovery.ts` 对此前成功恢复的重建。禁止把首读移入启动时限，禁止改时钟、补时、扩大或重置重试机会。
- 核 `index.ts:425–545`、`shutdown.ts` 和外层 finally。首读失败仍独立尝试末读和停机，保留采证错与清理错、原 H2 首错和真实返回，核 capture.close。未确认停止时保留所有权及未封前缀，禁止伪造完整 seal、PAUSED 或已释放。故障注入逐项断言读前后原生日志与调用计数无变化，正常封存及必需停机记录除外。

### A9 · 失败载荷边界

- A9 先在 `native-store.ts:10–25` 的 nativeEvidence 绑定新采集版本及禁止放行的判据。原 pre-Main 的 native-first、recovery-failure 与成功链保持原有字段、字节、顺序及原因处理。包括未证已处理且无 Main、无帧回执的读失败或原输入缺失，按原规则拒绝，缺口不补。原载荷严格为 `{state,delivery,reason,digest}`，保留 `index.ts:1082–1097` 的过滤、UNRESOLVED 和原摘要，`isolation.ts:961–967` 的 proved 原样精确比较。A9 用原字节金样和原审计独立验收，新增路径在 B9 前仍被原审计拒绝。
- 只有本步 Main、帧回执或已处理证据至少一项成立，且冻结匹配，才写新版 recovery-failure。精确结构为 `{state,delivery,reason,digest,version,stage,refs,observed,causeDigest,schedule,timer}`。version 固定 `feedback-v1`。refs 依次指向同一步 delivery、block、block-frame、native-first，缺首读时末项为 null。observed 逐项记本步 Main 序号、帧回执和原输入状态，未知用 null。digest 为 sha(reason)，causeDigest 为原始错误摘要，无底层异常为 null。timer 只取本代启动回执中与 boot 身份核对过的不可变值，schedule 取下述同次首读，缺项为 null 并阻断。原始证据只存私有域。若仅由原生读证实原输入已处理，以同次只读响应的该 Input 状态为据，离线再核修订。
- 新增 stage 和 reason 只允许以下一一对应的组合，全部通过 `/^(S_NATIVE|FORMAL_SECRETARY)_[A-Z_]+$/`。按首个失败阶段记录。不能落盘时保留缺口。只有 OBSERVED 可进入 B9 全项复算，原因码本身无放行效力。

| stage | reason | 条件 |
| --- | --- | --- |
| GUARD | `FORMAL_SECRETARY_FEEDBACK_UNSTABLE` | 读前不稳，未读 |
| READ | `FORMAL_SECRETARY_FEEDBACK_READ_FAILED` | RPC 失败、超时或无效读 |
| VERIFY | `FORMAL_SECRETARY_FEEDBACK_DRIFT` | 读后漂移 |
| RECORD | `FORMAL_SECRETARY_FEEDBACK_RECORD_FAILED` | 首读持久化失败，仍能安全记录错误 |
| OBSERVED | `FORMAL_SECRETARY_FEEDBACK_OBSERVED` | 首读已固定，原动作不再执行 |

B9 先核冻结版本和独立事实，再按分支精确比较整个载荷。局部禁止插入成员仅约束规定的相邻序列。`end === start + 3` 允许旧 pre-Main 早停家族和新版 OBSERVED 形态。旧家族含 `isolation.ts:1006–1054` 的 INELIGIBLE 及 WAIT_REFUSED（S_NATIVE_EXPIRED、S_NATIVE_NO_START），后两码也占相同位置，必须保留各自资格、到期与未生成 backoff 回执的证明。新分支还须核版本、阶段、引用及完整因果。其他失败、未知字段、位置碰巧相同、旧字段套新版或跨型拼接均不得通过。

### A9 / B9 · 停机界限

`index.ts:359–374` 启动未传 timer driver。`worker.ts:164–167,186–199,237` 走 `pump:false`、deliver 显式 settle，Core `api-v1.ts:31–44` 不建周期泵。`native.ts:208–216` 的 timerResult 只读已有事件，不能据此断言正式路径到期自启。Core `app.ts:138–202` 仍有异步任务及关闭时的中止，须证明实际静止。新终止只认本代 timer=false，禁止切换驱动。

1. 首读同一水位附带独立只读结果，分离原 First，禁止篡改原生状态。按类型和 ID 排序，记录同会话当前前缀所有未终结的工作记忆 CompactionJob、关联 PENDING MaintenanceCycle 的 ID、修订、状态、next_attempt_at 及其最早到期值。核归属与提取作业的更早重试，参见 Core `maintenance-cycle.ts:546–566`。以全部适用到期值最小者为界，遗漏、歧义、无从确定到期或无效时间一律阻断。B9 由首读水位的原生修订、末读、维护页和封存日志独立复算。
2. 首读后立即沿原异常路径停机。只做必要的失败登记、UNKNOWN、已完成前缀发布、末读与封停，无重试等待或业务命令。`formal/secretary/index.ts:282–303` 的 finally 先停适配器，内层 finally 关 capture。依 `index.ts:425–545`、`shutdown.ts:16–76`、`formal/capture.ts:137–180`，核 native-store → final-native → termination（worker 关闭及组退出、工具、PG）→ native-closed → final-ledger、域释放、formal.endpoint-stopped 和端点释放。H2 仅沿用 `isolation.ts:778–804` 的收尾白名单及各自精确次序，native-error 只作失败证据。提前 abort、缺回执、未关闭或时间矛盾均阻断。
3. **冻结允许新增的 Core 原生事务清单为空集。** 从首读水位至进程组退出，零新增 JournalTransaction、修订、事件、receipt、作业、模型或工具活动。由首末 sequence、digest、事件计数、`native-collect.ts:185–216` 的关前关后日志与对象、工作区、授权、传输和效果证明，连空事务及改后复原都拒绝。H2 收尾记录另核。作为本包保守界限，按同机未改写时钟核 `first.at ≤ final.at ≤ terminationRef.at ≤ endpointStoppedRef.at < earliestDue`（统一毫秒，first.at 指 native-first 外层的 at），以确认关停后的端点回执为上界。相等到期、跨期、时钟倒退或无法核对均 UNVERIFIED，即使未观察到发送也不通过。此界只限新版封停，绝不改变原 pre-Main 排期和启动边界。

## 4 · B9 封存证据和独立复算

将 `formal/host/isolation.ts:705–1178` 拆为公共核验、原重试审计和独立的终止审计。复用 `formal/secretary/native-{store,collect,proof,action-task}.ts` 的同一可信原始数据及局部读者。采集只增私有证据，离线函数只消费已验字节，不加载 SUT 或查询时钟、磁盘原域、服务或数据库。任何不足均不得退到另一条较宽路径。

1. **版本和封存。** 在 `native-store.ts:10–25` 显式冻结阻断证据合同与安全判据版本，经 `host/work.ts:98–129`、`schedule/batch.ts:419–429` 绑定 tooling、evidence、条件、日程和 spec。原生包布局或必需字节变化时同步升版。采集和重建都锁定准确版本，禁止按成员有无猜版本。`native-store.ts:85–192` 已读事件载荷和修订，但未保证 MASTER 的 Input.payload 与普通 MAIN 的拒发 request_ref。仅沿已知字段补齐所需 CAS，如 messages 命令参数、投递和反馈正文、提案和结果详情、原生调用和阻断请求。核路径、媒体类型、长度、原字节摘要、紧凑编码、引用闭包和无孤项。不得递归解释任意用户内容。保留去重、跨代增量和关闭后无漂移。
2. **宿主。** 独立 seal pin、完整 H2 有序成员、同一 run、freeze、domain、owner、epoch、generation、会话、实例、动作、阶段、唯一 RESERVED → UNKNOWN、首错及摘要、未决键、失败封存且无恢复全部匹配。按 `index.ts:651–689,712–761,774–869` 的组帧顺序精确比较 frame.evidence，即 effects → snapshot → 按 wire 序的 Main request-memory 引用 → 可选 assembly → 逐笔 call。另核 H2 写入位置。逐项从本步已核请求按 seq 和 callId 反查，每项 request-memory 必须在 delivery 及对应发送之前、同一 checkpoint 内且水位可证为祖先。非 Main 的 request-budget 独立核对。禁止集合包含替代精确比对。保留原 pre-Main 的连续切片约束。按 `index.ts:808–834` 从原投递、首个 Main 的完整 body、来源 ID、链接和路由重建 receipt。核真实 wire、请求及响应序号、版本、usage、上限、推理、唯一性和完成态，允许独立角色在本步重叠，禁止跨步借用。
3. **原输入和任务。** 仅对可证的普通 MASTER 文本输入，按原生事务核同一 messages 命令、请求 ID、唯一 Input 及 accepted、CLAIMED、唯一 HANDLED 和 input.handled。核原 loop、发送的 Main 链、唯一有效 task_propose 调用、参数、原生工具结果、提案、会话、任务、派发和 attempt。参见 Core `application-service.ts:397–430,587–594`、`main-loop.ts:110–198,810–818,1191–1221` 和 `main-tools.ts:52–105,189–256`。Task 的 session 可为空，经提案和执行绑定。原生 `native-action.ts:473–527` 只专核 write/bash，不证明 submit_result。复用 `native-action-task.ts:208–462` 对 Task 请求、工具投影、ModelCall、响应、assistant 的核验，另核唯一 submit_result、原参数和工具成功结果、Execution.SUCCEEDED 与 result_id、TaskResult、execution.finished 和同事务 RESULT Feedback。按 Core `execution-runner.ts:699–715,773–785`、`executor-tools.ts:164–175,480–489,541–559` 的实序，执行终态可以早于工具返回。不得强定跨角色的非因果先后或按工具名猜成功。
4. **反馈和拒发。** 依 Core `main-loop.ts:230–292,810–818,951–991,1109–1121`，原生 QUEUED → DELIVERED 对应同一新 Input 的 accepted，核 feedback_id、dedupe_key、result、task、execution、同事务双向关系与事件。feedback.delivered 载荷是旧记录。反馈必须是唯一待处理、已 CLAIMED、未 HANDLED 的 SCHEDULER 输入，属同会话不同 loop。与 Session.active_loop_id、claimed_input_ids、对应上下文和阻断请求交叉验证。以首读水位重建 Session、backlog、jobs、prefix、active、unresolved 和当前 block，核首末原生读、快照与日志。只认 `transport.ts:355–385` 首发前 MAIN 本地预算拒绝，sent=false，无该 loop 的 ModelCall、model.payload、发送、预留或重试。排除 731 行的 stage=final、过往阻断及其他原因。由封存的全请求和冻结档重算可用量、工具、World 和保守估计，核严格超限、模型、策略与来源。不支持的估算、无法核对的输入及多义映射阻断。
5. **终态。** `native-proof.ts:266–672` 重放每代日志、修订、事件、工作区和清单，取对应事务前缀，拒绝重启拼接、跨代补证和迟到活动。复用 `isolation.ts:632–694,735–847,907–990,1314–1426,1634–1747` 的绑定和全部门禁。终止形态精确要求 block → block-frame → native-first → recovery-failure → 原错误 → UNKNOWN，之后仅有规定的只读及停止事件。无额外活动、派发、重复或孤立引用。无重试结果时首末原生状态相同（独立读时点有序），有合法结果仍核本步 after。保持每代 native-store、restart-native 或 final-native、对应停止、native-closed 紧邻和失败 final-ledger，核进程组、工具、PG、端点、网络、租约、全部预留、原生操作和授权、模拟效果与真实回执，连零外效也需证明。所有异步外效都已闭合。保留 P8 对 world、未启动 shell、工作区首写、待审及重复读回的独立限制。缺首读时两个检查保留各自错误并指同一步缺口。一个检查失败不跳过其余项。

**核对细节。** 用 `formal/schedule/route.ts:10–44` 只读核首个 Main，无正式路由落盘。Core `main-loop.ts:332–343` 的 toolKey 和 stableID 连接 `task-planning.ts:344–373` 同事务 task.request.accepted、task.proposed 和 receipt。`task-feedback.ts:35–56` 由 RESULT 和结果 ID 生成反馈 ID。`input-origin.ts:42–53` 的 secretary_input 标签提供会话、输入 ID 和正文摘要，核 checkpoint、原生 main.message 和拒发请求中本轮的实际出现，防止同文替换。以实际合同核提案与工具入参转换，不能凭文本子串或时间接近推定。

**输出。** `inspectIsolation` 用一次已验原生重建给各项供证。按步骤单列采集阶段、原重试资格、终止原因及证据是否闭合。仅可证反馈终止时用独立的 NOT_APPLICABLE 与反馈终止类型，retry=null、无启动时间，逐项标明未产生。无证时保持 MISSING 或 CONFLICT，不填“未产生”。区分证据不足与已证明但政策未启用。首错及各阻断项可并列，避免任一错误掩盖其他结果。既有 `campaign.ts:469–475` 只从 retry 推断本地保护，另由实证输出受阻对象与已发计数。核 `continuation.ts:48–64`、`window.ts:403–409,538–608`、`bundle.ts:219–244`、诊断窗口与批次投影一致。公开输出仅计数、分类及脱敏引用。

## 5 · C9 独立决策

**Master 已决定「允许，完整证明后仅继续独立诊断单元」。** 仅对新冻结的严格 W，须证明原输入已处理、Task 成功、内部反馈 Main 未发、全部请求与外部效果已对账、失败域永久停妥。这会扩展当前实现可判 safe 的集合。A9、B9 先交只读取证与复算，保留显式政策阻断、safe=false 和零后继。禁止预埋放行分支、配置开关或删改原 RETRY。

- C9 另立提交、冻结新判据版本。只在新 W、private、Secretary、当前 pairPolicy、合法 deliver 且第 4 节全证齐备时，将其作为独立终止类型进入全项核验。以同一次可信重建结果为输入，禁止从报告布尔值、reason 或 retry=null 反推。原路径仍按原判拒绝。任一检查失败继续阻断。严格维持 `safe = blockers.length === 0` 与 `contained` 双检，模拟结果永远只有夹具效力。preflight、formal、其他反馈、多义或外效不明无新增准入。
- 通过只证明影响局限于已停独立域。原失败动作、原 S、原 P 运行域与任一已尝试部分不得恢复或重发。严格 W 返回 INCOMPLETE、不可续，无 selection、ready、评分或自动后继。仅沿 `diagnostic-window.ts:159–218,308–368,404–460` 既有显式入口，重核版本、身份、时限、全父链、原版 P 与 S 的独立摘要和隔离，再核未尝试槽。由 `registry.ts` 在独占租约内验证零交付、零预留、无原域或在途，追加唯一后继与逻辑槽位，先占再发。仅允许按同一冻结条件在独立新域尝试未发 P 一次。这是本包针对 S 失败场景的收窄，Master 对独立单元的授权原意不变。两臂已尝试则新增零。仅 DIAGNOSTIC_ONLY，原 S 失败永留。后续阶段各自重验原门禁。扩展原生重试、反馈处理、正式条件或新的后继权限均须另案。
- 新真实批仍需独立验收与另行授权。W08 永不适用。不得替换旧读者、补采、补签或复用 COMPLETE 来源补证（手册 162 行）。若目标是严格 SELECTED，反馈停域对账不能解决首切面或容量问题。由 Core 另行评估，当前不改估算、维护、摘要、任务、权限、模型、窗口、P 变体、语料、评分或 CI 时限。
- **D9 单列。** Master 授权在可缓解阻断时扩大共同窗口。复现 W08 的夹具维持原 128000 条件。实际窗口变更另交增量计划、独立复核、验证并重新冻结两臂。P9 不限定未来批次只能用该窗口，也不认定扩窗能解决来源不足。

## 6 · H9 历史隔离和 I9 验收

**分工。** 计划复核通过后，每包独立会话。H9 仅改 `host/window.ts` 封停摘要和对应 h6 测试，可与 A9 并行。A9 固定首读、版本、失败证据和原因合同。H9 与 A9 均单独验收并纳入本地候选分支后，B9 才从该集成头开始，接手同一 window.ts、版本、封存与报告。避免并改公共类型，合并交付前不派发。C9 依赖 B9 验收，涉及同一读者与版本，串行。A9、B9、H9、C9 全部验收后，I9 独占最终候选，重新冻结并复验受影响路径。PG18、Lima 与控制器跨树串行。每包交差异、准确头、实际命令与退出、首错、复测、跳过和停域回执。I9 同步 `docs/formal{,.en}.md`、索引和双语证据。

**H9。** `window.ts:518–534` 目前止于 W07。沿既有机制仅追加私有 W08 批名的 SHA-256，私下独立核原始值。不得公开批名或加入 legacy 特例。对没有任何旧目录的独立空树验证 W01–08 的 stock、window、resume、诊断父/子和重启路径均在开域或发出前拒绝。核假父、改名、复制旧冻结和降版不能获资格。禁止扩展 `lineage.ts` 兼容白名单。历史仅在原冻结读者、禁网、双禁、只读隔离副本以独立摘要重验。W08 核清单 3891 与 133 项、两份 H2、1090 笔事务和原 window-report 退出 1，逐项保持第 1 节结论。W06/07 按原证据回归，不能将新审计结果写回。私有副本不启动、不触及原件。

**最小复现和反例。** 先在 P8 同树的独立夹具复现首错，再改代码。同一全序 H2 夹具过正常封存和独立 pin，不对结果对象打补丁。如下各组均核拒绝后零新增投递、工具效果、预留、启动和后继。只在合法回环正例检查预期增量。

| 场景 | 验收 |
| --- | --- |
| MASTER → Main 工具链 → HANDLED → 任务成功与反馈 → 新 loop 本地阻断 | 复现旧双缺口及只前移首读的冲突。新域单次首读、末读相符、原请求逐笔计量、无重试。变动步骤、ID、长度、Main 数及并发完成顺序仍可核。仅有 Main、仅有回执、处理后无反馈、不同 producer、混合 backlog、不同任务、非 RESULT、final 拒绝、无关历史 block 全部拒绝。 |
| 原生机会 | 合法 pre-Main 成功和失败、此前成功后本次受阻、未决/active、等待拒绝、只有计时、无结果、重复结果、时钟倒退、+3711、+5000、+5001 ms、过期与取消。核原唯一作业、同源纠错、提交、裁剪、后继或 STILL_BLOCKED 及原阻断。 |
| 缺失和双错 | 稳定性前置拒绝、快照失败、读失败/超时、读后竞态、落盘失败、首读丢失和末读单独成功。再叠加末读失败、停组/工具/PG/端点失败、进程未确认、清单超时。核独立首错与次错、未封前缀、停机尝试和无恢复资格。 |
| 字节和冻结 | 逐字节回归原 INELIGIBLE、EXPIRED、NO_START、启动拒绝及恢复。逐项删改新版字段、阶段、原因、引用，旧冻结套新载荷及逆向、A9 或 B9 冻结即使全证齐备用 C9 复算均拒诊断，零新槽。只有新 C9 冻结可走正例。 |
| 到期与停机 | 正例列实际原生事务清单 `[]` 及时间界。故障夹具模拟首读至停机间到期并自启摘要经捕获发送、跨期但无发送、停机改写 job 或 cycle 时间、timer=true、丢失启动回执，逐项拒绝。注入仅在隔离反例，不驱动正式 Core。 |
| 崩溃、重启、篡改 | 在接收、处理、提交、反馈、首读、封停和槽位占用各点中断。合法 PAUSED 对照、计划内重启、代次/实例/水位冲突、串步借证、额外调用或效果、重复/缺失/重排引用、错身份/版本/预算、伪拒绝、响应重用、伪停机、授权或审批不闭合、字节损坏和重算摘要后语义冲突均拒绝。逐一变异第 4 节各条件，含无操作、world、shell、首写和模拟工具。 |
| 正常报告与后继 | 原 H2、exportFormal 副本和双禁 verifyFormal、严格失败报告、适用的批次导出与重建逐字段一致。正确保留分母、首错、失败帧调用、处理/绑定/双证、未测和无资格。伪 safe、仍有 blocker、缺封、过期、错误变体、悬空槽或并发争用均不得派发。C9 未启用时完整证明仍拒诊断。启用后另测唯一未发 P，一次占位，重复申请和跨进程复开拒绝，已试两臂零新增。 |

**程序正确性。** 干净非部署树递归核锁、独立空 HOME/TMPDIR、无凭据、禁止真实外连。回环测试与只读双禁分开。命令在支持花括号展开的 shell 内执行，追加所有新测试。

基线静态相对导入图（含类型及转引）覆盖以下现有测试。表中逐行累加，名称省略 measurement-formal- 和 .test.ts，v3 另用 measurement-v3- 前缀。可达性仅用于筛查，须逐项报告实际断言。无专测、环境跳过或未执行标 NOT_TESTED，尤其补 bundle、route 的入口负例。已核 `measurement-formal-h6-fault.test.ts` 是测试，`measurement-formal-h6-fault.ts` 是辅助文件。

| 模块 | 累计 | 新增测试 |
| --- | --- | --- |
| bundle | 5 | diagnostic-fault, diagnostic-policy, diagnostic-private, h6-private, h6 |
| campaign, diagnostic-window | 7 | isolation, schedule |
| continuation | 10 | h2, h6-recheck, h6-rehearsal |
| registry | 14 | h6-fault, native-store, retry-host, secretary |
| route | 19 | failed-witness, p4, prokbot-lima, prokbot-progress, prokbot |
| native-proof, native-collect | 28 | originals, secretary-history, secretary-recovery, v3 {i-stop,i,pair,readback,s,x2} |

默认命令不设置私有包、历史重放或运行时开关。后续仅在对应授权和隔离下分开执行适用组，不用零测试通过充数。

```sh
npm run check
node --import tsx --test --test-concurrency=1 test_case/offline/benchmark/measurement-formal-{block-adapter,block-probe,isolation,retry-host,secretary-recovery,secretary,window,diagnostic-policy,diagnostic-fault,diagnostic-private,h2,h6,h6-fault,h6-private,h6-recheck,p4,native-store,native-action,failed-witness,ledger,schedule,originals,prokbot-lima,prokbot-progress,prokbot,secretary-history}.test.ts
node --import tsx --test --test-concurrency=1 test_case/offline/benchmark/measurement-v3-{i-stop,i,pair,readback,s,x2}.test.ts
git diff --check
```

**原生回环。** 借用 `measurement-formal-h6-rehearsal.test.ts` 的隔离方式和 `measurement-formal-h6-fault.ts`，保留正常 `BENCHMARK_H6_REHEARSAL=window|recovery|late` 三种独立模式。每次只设其中一个，运行同一单并发 Node 测试命令并指定 measurement-formal-h6-rehearsal.test.ts，指定经核验的 H6_CORE_ROOT，禁裁判、仅 fixture 本地脚本端点。走实际 CLI、完整 H6 重验、真实适配器、隔离 PG18 和专用无挂载 Lima。用正常 pairReply 和符合 cap 的结构化 submit_result 回复调节反馈长度，以真实编码和原生日志证明只有反馈 Main 被拒。摘要错误另设对照。禁止注入产品状态、调窗或改计量。另验原 pre-Main 的真实 300 秒排期、原生实启、成功和失败，250 ms 余量仅作正例验收。

**冻结脚本计量。** 新反馈复现固定 `v3/runtime/script.ts:265–271,343–395` 与分词器锁。保持 `reply.usage === undefined`，encodeReply 对实际 `JSON.stringify(r.body)` 和编码的 `JSON.stringify(message)` 逐 1024 字符片用 cl100k_base 计 prompt、completion，total 相加，Secretary 缓存为零。事前冻结回复、编码和长度，按实际字节独立重算并核 cap、上次 Main usage 推估与本次回退。禁止覆盖 usage、伪造缓存、改计量或按实测反馈调参。未触发据实记录失败。

每组使用全新输入配置、编号、域、种子和台账，先 stock 再 status、resume。保留原版零发送和冻结变体判断。双禁按独立封存或决定摘要复算。

```sh
BENCHMARK_DISABLE_JUDGE=1 npm run benchmark -- formal stock --config "$CONFIG"
npm run benchmark -- formal status --run "$BATCH"
BENCHMARK_DISABLE_JUDGE=1 npm run benchmark -- formal resume --run "$BATCH"
BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1 npm run benchmark -- formal window-report --run "$BATCH" --sha256 "$DIGEST"
```

至少覆盖首切面不满的真实隔离前缀，经过动作 14 到后续 Task 反馈阻断，保留实际覆盖值。另做 8/12 的完整重建对照和全链完整但首段不满的拒选，后续帧不得追补。正常双臂 34/34、29/29、两段各 12、同域重启与后继作对照。C9 正例显式使用禁裁判的 `formal diagnostic window --config "$D_CONFIG"` 与双禁 `formal diagnostic window-report --run "$D_BATCH" --sha256 "$D_DIGEST"`，诊断全链保留原 W 失败，夹具永不签正式凭证。仅到动作 9、仅合成样本或没有触发指定阻断均不算该项通过。逐项区分脚本、真实 CLI、原生与历史只读。未覆盖标 NOT_TESTED。均为 FIXTURE_ONLY，无真实模型、裁判或能力成绩。

**退出与复核。** 错放、漂移、重复派发或停机不明立即停相关链，保留首错、原件、归属、私有清单和恢复说明。只撤候选并恢复已验代码与锁，不回退数据、不重派。调度逐包验收后由未参与调度或编码的本机 Claude Code 独立复核准确实现头。记录计划和实现各轮意见、处置、CI、Master 终审、合并授权、合后 CI、真实放行及关闭，分别登记。本计划复核不代替实施复核。

## 7 · A9 采集与停止的离线回执

### R2 计划复核

本机 Claude Code 对 `e261998ee0fad5f55d42ba41601328fedd894937` 的脱敏增量复核为 PASS_PENDING_CI。R1 两项阻断与六项修订均已解决。复核未覆盖诊断入口、注册表、维护周期和 Core 关闭写入。采纳 R2 建议，明细留私有诊断，OBSERVED 必须有四个引用、完整观察、排期和本代 timer=false。已到期的作业仍阻断隔离。核齐第 6 节列出的 31 个现有测试文件，含单独开关的 rehearsal。

### A9 初版实施与定向验证

A9 基于 H9 `a493075`。采集版本 `feedback-v1` 和禁止隔离的 `blocked-v1` 连同空事务清单进入 nativeEvidence，原生包布局未变。适配器在首读前后核对 H2、启动回执、工作进程、账本和捕获。按请求标识核完整闭合，允许历史回执按完成顺序返回。worker 仅读取同一水位，沙箱新增只读挂载 `native-schedule.ts`。提取作业由周期 ID 列表和来源键关联，owner_id 可能是 Main loop。任何独立 Main、帧回执或 HANDLED 证据均终止原动作。未改原退避和启动时钟。

新版 native-first 仅在外层增加 `feedback:{input,schedule}`，input 投影为 id、revision、session_id、producer、state。schedule 含按类型和 ID 排序的 rows 及毫秒 earliestDue。失败记录 refs 对四个完整 EvidenceRef 依序取 formalDigest。observed 中 main 是本步 Main 的 wire.seq 数组，receipt 是帧回执存在位，input 是原 Input 状态。失败记录的 schedule 仅含 rows 的 formalDigest 和 earliestDue。缺排期为无效读，timer 缺失或为 true 为核验失败。底层错误取 message 的 SHA-256，非 Error 取字符串摘要。无首读引用时末项为 null。

- 未修复的执行闭包在三组合成输入上均未发首读，期望一次的断言首次退出 1，原因为 FORMAL_SECRETARY_NATIVE_UNKNOWN。独立摘要的合成 H2 封存复现 MISSING_NATIVE_FIRST 与 FINAL_NATIVE/MEMBER，单补首读转为 ISOLATION_BLOCK。私有夹具首次生成时替换位置不唯一，后一次被 OUTSIDE_BENCHMARK_ROOT 拒绝。改在正常测试根内构建并验封，再转移自建样本。旧读者对新版合成封存也拒绝隔离。
- Node 22.22.0，隔离 HOME 和 TMPDIR，禁目标与裁判。首次类型检查 TS2322，补齐恢复捕获的可选正式字段类型。第一次定向测试 52/53，旧证据摘要仍作当前金样。更新金样并将旧值加入采集及重建双拒列表。下列命令复测退出 0，主组 53/53，另测重试守卫 1/1。新 7 项覆盖只读状态、精确载荷、分支否决、阶段故障、原字节与启动边界、最早到期和传输对应。
- 私有合成依赖下执行适配器的采集和停止闭包 11 组。原三组均首读一次、重发零次。读前拒绝不发首读，首读、读后或落盘失败仍独立尝试末读。进程组、工具和 PG 联合失败时保留采证错误，未释放域。此处模拟进程与关闭回执。初版未覆盖的实际 H2 控制器、端点关闭、PG、Lima、原生回环、B9 因果复算、C9、CI 与实发均为 NOT_TESTED。无历史改判、后继或能力成绩。

```sh
npm run check
node --import tsx --test --test-concurrency=1 test_case/offline/benchmark/measurement-formal-{block-probe,isolation,secretary-recovery,secretary-wait,native-store}.test.ts
node --import tsx --test --test-concurrency=1 --test-name-pattern='retry guard reports' test_case/offline/benchmark/measurement-formal-retry-host.test.ts
git diff --check
```

### A9 实施复核第一轮 · CHANGES_REQUIRED

本机 Claude Code 只读复核 `a493075..fc4d562` 的脱敏差异，未执行测试。B1 要求将适配器用例纳入仓库，M1–M4 要求补齐启动驱动、空流量与累计账本、旧失败字节和精确差异范围。修订版等待独立回审。

- B1 采用 [适配器测试](../../test_case/offline/benchmark/measurement-formal-block-adapter.test.ts)。走 executeSecretary、真实 H2、prepare → deliver、回环端点和工具桥关闭，按独立 seal 摘要重验。仅在测试中替换产品、PG、设置、源核验、原生采集和诊断。实测五阶段分别为 guard、read、drift、record、ok，另有 ack、timer、double、cleanup。这九项每项 20 断言。guard 首读 0 次，其余各 1 次。所有用例均尝试末读和停机，未重投、未发 retry、无 retry wait、backoff 或 route。联合故障保留 H2 容量首错和域归属并拒绝封存。首读与失败记录均写入失败时仍抛容量首错，cause 为包含两错的 AggregateError，缺成员继续阻断。
- M1 见 `v3/secretary/worker.ts:165–169`。open 以 driver 是否等于 timer 选择实际 serveCore 分支并返回同一布尔值，适配器只从本代启动回执取值。VERIFY/DRIFT 也涵盖 timer 缺失或为 true，不能据此推断发生竞态。Core `model-retry.ts:121–134` 使用毫秒 ISO UTC 字符串。当前 OBSERVED 只覆盖有确定排期的 FAILED 工作记忆作业、其 PENDING 周期和可核的关联提取。其他未完成状态没有此正例，非 CompactionJob 周期不参与排期。B9 复用 nativeSchedule 的排序和最早时刻，仍须独立证明停机期间零新事务。
- M2 见 `v3/secretary/index.ts:653–697,895` 与 `v2/sandbox-ledger.ts:963–986`。观察总是产生 wire 数组，空流量为 []。effects、fixtureState、resourceReads 都源自同一累计快照。独立纯函数 readBoundary 核对这些字段、H2 和本代身份。仓内 17 组均验证空流量，ok 由 HANDLED 触发。Main 和帧回执各自的否决仍由单元夹具覆盖。
- M3 同一合成依赖分别加载两个提交的原适配器和资格源码，比较 H2 失败成员原字节。active、missing、withdrawn、both、invalid、pre-read、expired、late 各 18 断言。初版与基线 6/8 相同。原输入缺失时，若并存活动调用或无效阻断，初版将 S_NATIVE_UNKNOWN 或 S_NATIVE_BLOCK 提前改为 S_NATIVE_PENDING。首次适配器 15/17 通过。移除抢先判定，将补充核验置于旧版对应顺序，只有原输入待处理才算重试排期。复测与基线 8/8 字节相同，适配器 17/17，共 324 断言。真实 MASTER 缺请求资源时 observeCore 会先拒绝。类型检查首轮发现测试断言类型未收窄，已显式标注 TestContext。历史对比首次加载钩子返回空值，改用解析钩子复测。
- M4 执行 `git diff --stat a493075 fc4d562`，12 文件，+1165 / −45，不含 window.ts 或 h6.test.ts。
- Node 22.22.0，逐命令隔离空 HOME 和 TMPDIR，未设置私有、历史或运行时开关。第 6 节类型检查、两组串行命令与差异检查均退出 0。formal 通过 316/331，跳过 15。v3 通过 34/43，跳过 9。单独加载 h6-rehearsal 未设置模式，未执行原生演练。跳过项、真实 worker 回环、B9、C9、CI 与实发均为 NOT_TESTED。

### A9 实施增量复核 · PASS_PENDING_CI

本机 Claude Code 复核 `fc4d562..1fe774f` 的脱敏差异、源码片段和测试摘要，确认 B1 和 M1–4 已处理。复核未运行测试。

## 8 · B9 封存证明与宿主审计的离线回执

**B9 仍禁止续行。** 新证据固定为 `native-store-v2`、`feedback-v1` 和 `blocked-v1`，摘要 `64f881bb716d53e20febcd7a7b5f6b4ad03708a31aafd2776fbcbcab5bbbd1bb`。拒绝 A9 冻结。完整证明保留 `FEEDBACK/POLICY_BLOCKED`、safe=false、retry=null 和原始 UNKNOWN。未授权新动作，未转换历史记录。

- `1e47f1e` 与 `dabd1c9` 在同一次原生重建中核对消息、任务、执行与反馈的事务、对象、事件、请求和结果。只在整条代际链完成后为隔离的末代构造证明。私有解码后的行不再修改，冻结列表副本，另行复制调用方的请求、快照和预算。按本步请求序号选取所有角色。Main 系统消息按本轮快照摘要定位，World 预留沿用锁定 Core 的预算激活条件。Pi 在本地拒绝后生成零用量错误消息并推进检查点，拒绝请求仍指向之前的检查点。
- `145e38c` 与 `9dc69a8` 把 [宿主终止核验](../../test_case/online/benchmark/measurement/formal/host/feedback.ts) 与原动作资格分开。必须是配对策略且有新调用，故组帧一定有 assembly。按顺序检查请求、按调用关联的内存和预算、实发、回执、组帧及完整元数据。重放前缀发布时只用记录前的引用快照，回调逐项核对封存成员。原发布也只读取一次引用副本。投影共用 isolationReport，仅将 calls 换为数量。campaign 单列本地反馈 Main 保护。contained 继续要求 safe 且无阻断。只有另行冻结的 C9 才能在完全复算后按第 5 节判断。
- `unchanged` 要求首末读除时刻外相同。末水位匹配日志序号、摘要和事件总数，进程组退出前后两次采集要求日志、工作区、对象和边界相同，空事务同样阻断。按每个实发请求核调用、上下文、载荷和捕获，排除反馈循环发送或预约。Core 的 retryNow 在该 worker 未被替换，使用 Date.now。H2 使用同机 UTC 毫秒时间，执行第 3 节的严格到期界限。
- 本机 Claude Code 对原生初版给出 CHANGES_REQUIRED，担心后代借用证明。增量复核 `dabd1c9`、宿主 `145e38c` 和测试 `6f31898` 分别为 PASS_PENDING_CI，均只审脱敏差异。原生隔离后再接一代，无论是否保留 stopped，均命中 NATIVE_QUARANTINE。保留一般 ledger 则更早命中 NATIVE_ORDER，见 `bb83db7`。

元数据增量 `6f31898..9dc69a8` 的脱敏复核同为 PASS_PENDING_CI。原生停止和账本的会话与水位已由 `native-proof.ts:479–480,519–520` 绑定。帧内各项按来源匹配前一水位、当前快照或调用时水位，见 `host/feedback.ts:129–170,227` 和 `host/isolation.ts:833–839,951`。未绑定标记与 H2 `run.ts:67,237` 一致，变化会阻断复算。`v3/secretary/index.ts:301–320,845–875` 的 request-budget 在三个标识中只设置 call，后续调用记录另设 Task 和执行标识，真实字节待 I9 验证。store-kind 和 sent 变体分别在更早的原生成员和重试检查被拒。missing-pages 已封存的下一项是 native-store，与应发布的 pages 顺序矛盾，故为 CONFLICT。缺失 native-first 则为 MISSING。

### 定向测试与首错

[合成 H2 测试](../../test_case/offline/benchmark/measurement-formal-feedback-isolation.test.ts) 由独立执行者基于 `5ccae5d`、`6f31898` 组装，`9dc69a8` 补反例。82 例均通过，含两种执行完成顺序、一个旧冻结、四种缺首读阶段及 75 个指定错误码的重哈希冲突。步骤 2 和 3 的本步实发分别为 3、4 笔，另有 0、1 笔历史调用。本地估计分别为 118178、119778，可用 109312。核对源封印、导出重建、窗口投影与 campaign 计量。旧冻结用例只证明当前读取器拒收。四个阶段各自保留首读缺失及末读关联错误，不据此断言后续记录均未生成。

首轮夹具类型检查报 TS2339，宿主提取漏掉 boot 报 TS2304，均修复。首次原生复算因校验遗漏 Pi 的 usage.cost.total=0 报 FEEDBACK_LOCAL_ERROR。首轮独立测试 65/66，反向关联先报 MALFORMED，增加历史长度检查后报 FEEDBACK_ACCEPTANCE，专项 1/1。最初伪造发布 session 和关闭记录的 task 两例均误标完整，策略仍阻断。补齐未绑定字段与类型核验后定向 19/19。

Node 22.22.0，隔离 HOME、TMPDIR，禁用目标和评审。以下命令退出 0。共 301 项，通过 296，失败 0，私人排期 5 项跳过。上述均为 FIXTURE_ONLY。跳过项、历史域重放、原生服务回环、PG、Lima、C9、CI、真实派发和能力评分均为本包 NOT_TESTED。

```sh
npm run check
node --import tsx --test --test-concurrency=1 test_case/offline/benchmark/measurement-formal-{feedback-isolation,isolation,native-feedback,native-store,native-action,block-probe,failed-witness,ledger,secretary-recovery,schedule}.test.ts
git diff --check 1fe774f 9dc69a8
```

## 9 · C9 新冻结严格 W 的隔离判定

Master 仅授权在证明完整后继续独立诊断单元。`99f1e99` 之后的 `0b83d6a` 单独冻结 `private-window-diagnostic-v1`，证据摘要 `65dc3a30ca1bb414ebc761a50f1d68a8725dc94fef188a74ec34826e1fc8ddb1`。采集、载荷和封包布局沿用第 8 节。终止核验使用同一次可信原生重建，所有独立检查仍须通过。仅当前版本、私有轨的严格 W 中，S 投递失败满足上述证明时可通过隔离判定。诊断 W、预检及正式批即便证据完整也保留 `FEEDBACK/POLICY_BLOCKED`。旧冻结不能升级。stock 只有 P，不走 S 的原生重放，因此[诊断父链读取器](../../test_case/online/benchmark/measurement/formal/host/diagnostic-window.ts)同时核对 stock 和 pair 的证据版本。

- [封存测试](../../test_case/offline/benchmark/measurement-formal-feedback-isolation.test.ts)涵盖两种执行完成顺序、A9 和 B9 旧版拒绝、三个范围反例、四个中断阶段和 75 个重哈希冲突。预检和正式反例对合成工作负载按相应用途重新冻结。两项正例的 H2、独立导出重建、窗口投影和 campaign 计量一致。隔离通过，retry=null，反馈未发送，封停期间事务为空。原动作仍为 UNKNOWN，严格 W 仍为 INCOMPLETE、不可恢复，无选择或评分。
- [父链测试](../../test_case/offline/benchmark/measurement-formal-feedback-parent.test.ts)复用 P7 零发送 stock 写入函数原字节和 B9 失败 S 写入器，仅替换测试根目录、外部源码及容量探针。A9、B9、旧 stock 混入当前 pair、未完成封停及各项父链摘要变化均在新增槽位前被拒。当前封印的窗口结果与诊断父行保留相同失败和隔离字段，父链仅列未派发的 P。另在相同条件、新诊断域下，测试登记一次后继和一个逻辑槽。中断后由另一进程验证拒绝重开。未新建后继 H2 域，未启动控制器或派发。已有的两臂均已尝试用例返回零剩余臂。
- 改动前首轮 1/4 通过，两个正例和预期旧 B9 拒绝仍命中原策略阻断。含新摘要的定向复测 5/5。父链夹具初版缺公开评分提示文件，跨进程首轮 HOME 与测试仓库重叠触发部署保护，分别补齐公开 runner 文件、分设同级 HOME 和测试仓库后通过。类型检查 TS2345 涉及夹具源码字段不全、只读臂列表和诊断字面量类型，补齐字段并显式标注类型后通过。未放宽校验。

Node 22.22.0，每条命令隔离 HOME 及 TMPDIR，无凭据，双禁。以下命令退出 0。定向 142/142，另选四项诊断门槛测试 4/4，均无跳过。均为 FIXTURE_ONLY。原生回环、控制器租约争用、P 实际派发及诊断终报、PG、Lima、历史重放、私有标本、CI、真实模型及能力评分均为本包 NOT_TESTED。128000、锁、标本、产品、重试规则和正式门槛未变。I9 与独立实施复核另行记录。

```sh
npm run check
node --import tsx --test --test-concurrency=1 test_case/offline/benchmark/measurement-formal-{feedback-isolation,feedback-parent,isolation,native-store,native-feedback,block-probe,secretary-recovery,failed-witness,ledger}.test.ts
node --import tsx --test --test-concurrency=1 --test-name-pattern='^P7 binds|^W never retries|^a selected W|^interruption, adjacent' test_case/offline/benchmark/measurement-formal-diagnostic-policy.test.ts
git diff --check 99f1e99 0b83d6a
```

### C9 实施复核 · PASS_PENDING_CI

本机 Claude Code 对 `99f1e99..0b83d6a` 的脱敏差异及摘录给出 PASS_PENDING_CI，无阻断项。复核未运行测试或类型检查，未通读 registry、termination 证明链和 window 全文，未提供 CI 结果。新实发仍须独立验收和单独授权。

非阻断意见及处理如下。第 8 节保留 B9 历史冻结，本节单列 C9。当前豁免跟随 `windowVersion` 常量，D9 变更窗口前须明确绑定、重新审查并冻结。S 限制来自 `inspectIsolation` 中仅 S 进入的候选分支，配对策略在 SCOPE 和 `capacityBoundary` 检查，终止核验后仍有任一阻断即拒绝。`readDiagnosticParent` 只读，内部 `strict` 要求双禁，生产调用保留 `offline` 包裹及独占租约。后续调用方不得把读取结果当作派发许可。

## 10 · I9 集成基线与首次失败

Benchmark `d8136e8af57e5a88a603115f548fe8a9d2540cd7`、Core P8 执行锁，128000，FIXTURE_ONLY。离线五组复测合计 445 通过、26 跳过，源码、依赖、类型及差异检查通过。首次失败包含受限进程探测引发的 `CONTROLLER_LEASE_LOST`、本地捕获绑定失败及夹具通道开关冲突。调整验证环境后复测。原生结果来自正常 CLI、原生运行库和本机脚本回环，工作与评分均无真实模型调用。

| 原生对照 | 结果 |
| --- | --- |
| 已处理输入后的反馈 Main 本地拒发 | 反馈零发送。严格 W 仍为 INCOMPLETE，且不可恢复、无选择。独立复算验证隔离安全和唯一未派发的诊断 P 槽。诊断 P 完成 34/34 动作、29/29 投递，父域原判保留。 |
| 同类拒发但有额外终态摘要作业 | 必需首读缺失且末读证明不足，隔离不安全，P 未派发。首次核对脚本误判作业列表，后用同一封存离线重验实际失败作业及阻断。该对照的 CLI 恢复与诊断拒绝未执行。 |
| 暂停恢复后的封存拒绝 | S 恢复后完成 34/34，切面为 11/12、10/12。首次 CLI 报 `FORMAL_UNRECONCILED`，双禁复算仅有 `NATIVE/MALFORMED`。只读追查定位到跨启动捕获端点变化时，各次启动仍与最终概览比较。P 未派发，无诊断或 W 裁决。该故障是否由暂停独有尚未证实，修复另冻复验。 |
| 无暂停双臂对照 | S、修订 P 各完成 34/34 动作与 29/29 投递。S 两切面各 12/12。同域重启、停域与双禁复算通过，回环无选窗。 |

该头的同作业到期恢复、迟启、截止与重复尝试仍为 NOT_TESTED。修订头 `e1b5382c4f2d247690c2591b1f822133f5245361` 在 128000 仅复跑已经启动的压力对照。暂停恢复后的 S 越过原封存阻断，完成 34/34 动作，其余七组未复跑。压力、配对、双禁复算及整体验收仍以独立最终验收为准。[暂停恢复实施记录](evidence/issue8-formal/I9-paused.md)W01–08 永久封停，使用各自原冻结读者双禁复算。W06–08 的只读复算保留原报告和退出结果。W08 仍为 INCOMPLETE、隔离不安全、不可恢复，无选窗或诊断后继。

## 11 · D9 共同窗口与一次自然退出

新冻结固定 `windowPolicy=issue8-fixed-200000-v2`、共同窗 200000、`expansion=null`。固定历史形状的离线复算在 200000 留有正余量，实际请求、原生维护和上游容量仍需验证。新冻结将 Go 公告从 1017 更新至 1214，请求模型和预期返回标识继续是 `deepseek-v4.1-flash`。公告不能证明当次服务后端版本，返回版本缺测仍记 UNKNOWN。W4 工作量、两段来源切面和维护机会沿用原日程。窗口大小本身不能启用新门。政策绑定新封存、证据版本、两版 P 设置和后继交接。缺标、错标或不一致的回执不能执行或晋级。历史对照沿用各自的冻结策略。

**Core 模拟 cold。** D9-B `d233d55c528bcd10d9cc283df5ce3eadda06f097` 锁定 Core `2c2cd4426512918b0ab364f63b34e61cc62a61a5`。同题、同节奏的新域完成 22 笔本机脚本调用。一次正常裁剪移除三个原输入，计一个退出事件和一个去重上界。相邻 Main 证实原文退出，后续及同域重启后均未重驻。退出后独立输入有非空持久回复，重启后新问也有检索和非空持久回复。双禁报告一致，独立复算与新准入通过。未观察到恢复阻断，严格候选仍为 0/4。旧 v1 的单一上界 `W_CORE_CAPACITY` 首败保留原判。Core 候选范围的独立复核为 PASS_PENDING_CI。该流程证据为 FIXTURE_ONLY，真实 cold、选窗、评分和能力均未测。

**W 准入。** 每臂只从两个既定切面来源取证。至少一条由正常维护在重启前 `exit` 首个 Main 时已经退出，且同条在恢复后的 `restart` 首个 Main 仍退出，期间不重驻。S 核实际原文、原身份和相邻请求，P 核归档、有效移除、采用顺序和原文。两个预定重启后步骤均须有 Main，至少一步须以已绑定的新输入和持久非空答复证明独立续作。第二条来源仍须可核对，允许仍在场。两段仍各需 12/12 来源覆盖及各自维护证据。动作、投递、工具、角色、正余量及同域恢复各自验收。严格和诊断读者按同一截止与证明复算。原文再驻导致 S 见证未决，P 的自然退出前提未满足。无法解析的续作流留下缺口，另一笔有效答复不能填补。

**集成复核。** 独立 Claude Code 对 W4 退出改动 `e1b5382..31b4a76`、D9-B 策略及锁 `31b4a76..d233d55` 分别给出 PASS_PENDING_CI。复核限差异和摘录。前者的原生读者测试使用替身，未直接核 C9 与 PAUSED 交互。后者核锁、后继策略和新 `nativeEvidence`，其版本绑定 `capture-budget-v1` 与 `private-window-diagnostic-v2`。Core 读者仅审摘录。复核者未运行类型检查、测试或 CI。当前通过的 200000 证据为 Core 模拟 cold。D9-B 的 H6 原生双臂 CLI、双禁复算、CI、真实工作和评分待验。运行 W 前须用锁定的干净 Core 检出和同一模拟封存复读容量；普通 CI 检出不提供该封存。

### 历史读者

D9 拒读 W01–08。双禁复算应从原冻结的 Benchmark 与 Core 检出开始，按原锁和独立封存摘要校验。历史检出参考下表；实际源清单仍以原封存为准。

| 批次 | 原 Benchmark 检出或核对入口 |
| --- | --- |
| W01、W02 | `a236e2ba8b40e59654a6550e6aa29547b6ebd05a`、`2653e9f59f5cf44bf445612e130d6510e602d43f`，见 [W01](evidence/issue8-formal/W01.md) 与 [W02](evidence/issue8-formal/W02.md)。 |
| W03、W04 | `b44cffc7a684a9ed58662b94d0500aeaad6ba6cc`、`3bb61ad8ffea79672cf9787ac034735d147d6d2a`，见 [P5-B1](evidence/issue8-formal/P5-B1.md) 与 [P6 隔离验收](evidence/issue8-formal/P6-isolated.md)。 |
| W05、W06 | W05 按自己的冻结来源清单，W06 用 `78cf64d5ff429d75dd8a2582be79c3a7ccc4f5e8`，见 [W05–06 回执](evidence/issue8-formal/w05-w06.md)。 |
| W07、W08 | `d3f45a7a2b078fa4307cc7356d78d142e645e083`、`e2a31677df5492fe42665d407b73538d5d5f3376`，见 [P8 历史记录](fix_20261215_issue8_formal.md)及上文 I9 基线。 |
