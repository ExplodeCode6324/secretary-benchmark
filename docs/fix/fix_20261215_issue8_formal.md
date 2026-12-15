# #8 × Core #125 · P8 恢复资格与独立域操作证据

2026-12-15 HKT · [English plan](fix_20261215_issue8_formal.en.md) · [本轮记录](#本轮记录) · [P7](fix_20261214_issue8_formal.md) · [隔离合同](evidence/issue8-formal/P7-isolation.md) · [手册](../formal.md) · [#8](https://github.com/ExplodeCode6324/secretary-benchmark/issues/8) · [Core #125](https://github.com/ExplodeCode6324/Secretary/issues/125)

**R2 计划回审 PASS_PENDING_CI。[B8a 离线实施回执](evidence/issue8-formal/P8-B8a.md)和 [B8b 原生证据与首写回执](evidence/issue8-formal/P8-B8b.md)已提交，I8 与最终实现复核待完成。** `codex/issue8-p8-isolation` 基于 [#15](https://github.com/ExplodeCode6324/secretary-benchmark/pull/15) 合入的 `main@5ca723860017802483b57527144f6172caa5b7ca`。Core `codex/benchmark8-p8-operations` 基于 `main@3306c2a0a30ec0a22c46a2353962d8a61b7fa8b3`，配套计划 `docs/fix/fix_20261215_issue125_integration{,.en}.md`。均以 main 为目标。树分别与 W07 的 `d3f45a7a2b078fa4307cc7356d78d142e645e083`、`6bdadd114f67d3af1aee37414e048da6bf2cb7a1` 相同，历史样本仍绑定原执行头。

## 为什么要改

本轮核源码，以下现场数值引自合并后独立复验摘要。W07 完成 17/34，第 18 动作 UNKNOWN。H2 #1011、#1017 的 active=0、unresolved=4 与 Core Tx1611 一致。四次 shell 报 PROCESS_NOT_READY，进程 STOPPED，操作 DISPATCHED/NOT_STARTED，缺回执与裁定。#1012 报 S_NATIVE_UNKNOWN，#1013 保留 FORMAL_SECRETARY_CAPACITY_BLOCKED。未进入等待，无本次启动时间。此前 124 次 HTTP 200 不能消除未决效果。原判三项阻断须保留。

- RETRY 首先缺 backoff。FINAL_NATIVE 因四项未决失败。EFFECTS 在快照第 3 项 shell 即短路。第 5 项 file.write 当时未求值。Tx1141 一次 SUCCEEDED/APPLIED，两次成功工具返回同一 ID，参数内容、回执证据及本域目标 20 字节相符。独立看仍不符合旧版只接纳有 world 详情的 APPLIED 规则，不能据此补判或再算一次实测失败。
- W01–07 封停，W07 仍为 INCOMPLETE、resumable=false、isolation.safe=false。无 SELECTED，无诊断后继，修订 P 未发。正式执行和评分每臂各 0/108，可判各 0/405。缺测与能力失败分列。目标仅为新域证明与拒绝理由的程序正确性，禁止按批号、特定事务、路径、内容、次数或错误文本特判。

以下行号相对基线 [measurement](../../test_case/online/benchmark/measurement/)。Core 行号相对其 `src/pi_secretary/src/`。

## B8a · 资格与缺证

[原生读取](../../test_case/online/benchmark/measurement/v3/secretary/native.ts) 58–69 收集 UNKNOWN、RESULT_UNKNOWN、DISPATCHED 及在途调用。[适配](../../test_case/online/benchmark/measurement/v3/secretary/index.ts) 862–1033 在 block、block-frame、native-first 后先调 [eligibility](../../test_case/online/benchmark/measurement/v3/secretary/opportunity.ts) 11–96，再等待、记 backoff、尝试启动、在 finally 记 native-timing，成功返回才有 native-result，异常统一记 recovery-failure。[isolation.ts](../../test_case/online/benchmark/measurement/formal/host/isolation.ts) 592–637 却先读取三个后续成员，851–889 在隔离失败域还依赖 native-result.after。

交付只读分类和各入口一致的错误明细，主要改 `formal/host/isolation.ts`，核 `recovery.ts`、`campaign.ts` 474、`window.ts` 572、`bundle.ts` 和诊断读者。按冻结版本、独立 seal、H2 完整有序成员和本步唯一引用，先核首错、域、owner、generation、实例、会话、投递、输入、原生序号和摘要、预算与快照水位，交叉核原生未决 ID、进程、调用和传输。区分适配器的原生拒绝与笼统异常。保留更早成功恢复的 `recoveredBlocks` 审计。资格检查只用封存输入，禁止调用 worker、等待、补时钟或重发。

| 条件 | 预期读回和门禁 |
| --- | --- |
| 同步快照、原生事实与唯一 recovery-failure 的原因和摘要共同证明资格检查已拒绝，之后无等待、启动、结果、恢复、额外预留或迟到活动 | 明示未获资格和具体原因，后续证据未产生，retry 为空，无启动计时。仍为 RETRY 阻断。缺原始事实、仅有字符串、矛盾或额外成员一律缺证或冲突。不得推断其他请求未发送。 |
| 已具资格，等待前中止、等待后拒启、启动后仍失败，或应有记录缺失 | 分阶段核顺序和唯一性。只有独立证据能证明提前中止才报告对应阶段。资格通过且后续缺证不能归入资格前拒绝。计时在 finally 可能存在而无结果。缺必需成员、重复、错序、迟启、时钟漂移、资格或结果不明均阻断。 |
| 完整的既有重试及成功恢复 | 维持 637–733 和 `recovery.ts` 对到期、唯一实启、原生 +5000 ms、截止、作业、来源、请求及结果的全部约束。原已允许的完整可隔离失败仍需所有其余门禁通过。只在有完整证据时填原 retry，保留原先的 Main 拒发和实发口径。 |

FINAL_NATIVE 独立核每个停域前最后原生观察、快照、终止和原有结果绑定。无资格时绝不伪造 after 或跳过停域证明。任何 active、unresolved 或停域漂移独立阻断。EFFECTS 即使另一项先失败也要核验，分列每笔失败及缺证，避免短路遮蔽。沿用 `inspectIsolation` 1050–1147 的全项通过和 `continuation.ts` 48–56 的双重检查，`diagnostic-window.ts` 191–200 先验父批再看未发臂。

**验收。** 同一最小封存逐项变异，覆盖真实资格前拒绝形态、伪拒绝、active 与未决分别存在、资格通过但缺 backoff、缺 timing、缺 result、仅 timing、错序或重复、迟到、此前恢复后本次失败、W06 形态 +3711 ms 已启动再失败、正常成功与停域漂移。比较报告、导出、双禁重建、首错和阻断，拒绝路径新增投递、预留、启动及后继均为零。

## B8b · 新域的原生证据

[observer.ts](../../test_case/online/benchmark/measurement/v3/secretary/observer.ts) 449–480 读操作页，仅对 world 批次取详情。Core `application-service.ts` 1755–1781、`api/protocol.ts` 59–108 投影进程状态、隐藏 parameters_ref 并转换对象引用，展示文本可能截断。现有 `v3/secretary/index.ts` 172–190 的桥接工具记录和 `isolation.ts` 1155–1384 的沙箱账本重演覆盖模拟工具，不能替代 Task 原生效果。1387–1437 对 NOT_APPLIED 也未要求启动回执。

1. **封存。** 在 `formal/host/work.ts` 97–139 的 evidence 摘要绑定新证据版本，经 `formal/schedule/batch.ts` 419–429 进入冻结。只在新正式适配器引入局部采集与纯读者，主入口 `v3/secretary/index.ts` 405–481。核 `formal/secretary/index.ts` 26–146 的 PAUSED 恢复及 `formal/journal.ts` 的 H2 成员、封存、复制和重验。每个实际启停周期记录完整原生操作与授权清单，含空集。记录初始独立工作区基线，按每次重启及停域前稳定水位采集只读原生证据；停妥后、释放归属和封存前再核最终文件和日志无漂移。保持 final-native 与 termination 紧邻，关联 restart-stop、boot、跨周期前缀和末次终止。保留正常 ledger 与失败 final-ledger 区别。读取失败也要执行停机，留首错与清理错，缺证阻断；隔离失败域不签 PAUSED。
2. **独立复算。** 由可信仓根和冻结 domain 构造 `.local/benchmark/secretary-formal/<domain>/home/core`。私有 H2 随域保存可复核的日志前缀、相关原生对象、初末文件清单与所需目标字节，按摘要去重。核连续事务、previous_digest、payload 原字节摘要、owner epoch、修订、事件、最终水位和对象 `objects/<sha256>` 的路径、长度、类型及原始摘要。核全部操作和授权 ID 与原生修订、快照投影双向一致，漏项、额外或重复均拒绝。按运行、冻结、域、owner、代次、会话、任务、执行、attempt、意图、动作、tool call、操作 ID 和修订绑定。Task 的 scope.session_id 可为 null，需经任务及执行证明会话。离线只从已封字节重建，不访问活动工作区、API、数据库或命令，不依赖展示文本或补写。不得套用仅限 COMPLETE 的 `formal/secretary/sources.ts` 补证入口。
3. **shell。** 只采信 C8a 同次派发、版本匹配、可证未启动的 FAILED/NOT_APPLIED 原生回执，核任务调用、规则或既有授权约束、派发、启动门、停止、结果事件和工具错误链。另核受保护的同修订结果事务和独立停机依据。就绪前退出可由本次唯一命令写端证明门已关闭且从未尝试启动，不能据此推断组已停。若确无子进程则须证明未创建组。若缺 ready 身份且已创建子进程，则须核同次 detached 子进程及新组归属、退出和独立组消失证明。FAILED/NOT_APPLIED 与 UNCONFIRMED 可并存，停机不明独立阻断。`v3/secretary/native.ts` 58–69 仅从状态和效果取未决，不能据列表为空放行。对新域同步核进程状态，未停不得进入原生重试、恢复或后继。保留原始效果分类。STOPPED、NOT_STARTED、异常字样或单个布尔值均不充分。已应用 shell/program 不在放行范围。未派发的原有效待审仍按原双向 WAIT_AUTH/PENDING 规则。未知、冲突、部分效果、缺证及人工裁定替代原生结果均拒绝。保留既有 world.change 详情、授权列表、PG、进程组、捕获端点、工具、网络、租约和最终账本检查。

**文件只读核验（B8b 第 1–3 项范围内）。** 按下表重建事实、审计回执和重复计数。即使每项匹配，默认仍保留 `isolation.ts` 1422–1424 的 APPLIED 限制。报告分开列证据是否完整、原生写入次数和隔离是否成立。禁止从审计字段、封存版本或配置自动产生准入。

| 证据链 | 必须逐项成立 |
| --- | --- |
| 请求与授权 | 对照 Core `execution-runner.ts` 473–499、`executor-tools.ts` 221–267、`authorization.ts` 51–149、455–491、774–881。由已核 Task wire、ModelCall、assistant 和 toolResult 的 agent.message，核 write、参数原字节与哈希、意图和执行绑定、唯一 HOST 派发及结果、同一有效默认模式与 builtin:workspace-write 修订 1，无 authorization_id、旁路授权、裁定或重试。不能以授权表为空替代核验。 |
| 路径与前态 | Core `scheduler.ts` 53–55、`scopes.ts` 37–54、224–260、`task-sandbox.ts` 172–217、`effects.ts` 228–264。由本域根和 task ID 推导 NONE 绑定 `workspaces/<task>/work`，参数须规范相对路径，解析结果与原 action.resource、实际唯一目标严格相等。不能用证据提供的绝对路径寻址。初态清单及无竞争修改的完整历史证明缺席，expected_resource_revision 必为 ABSENT 且派发前原生复查通过。拒绝逃逸、别名、任一层链接、非普通或多链接文件、跨任务或跨域、重复目标及无法解释的变动。 |
| 结果与终态 | Core `effects.ts` 281–310、`store.ts` 428–471、564–644。仅 SUCCEEDED/APPLIED，原生 receipt 的 result 须符合锁定 Pi 的成功结构且指向同一目标，evidence 是该文件的 text/plain 对象。请求 content 的 UTF-8 原字节、回执所指 CAS、停域后真实目标逐字节、长度、摘要相等。安全逐层检查，末端禁止跟随链接，核打开前后和读取后设备、inode、类型、链接数及水位稳定。任一缺失、错位、替换、截断或漂移均拒绝。 |
| 幂等 | 区分多次工具返回与持久效果。首个成功绑定唯一派发和结果，后续仅允许同意图、同参数、同作用域、同 ID 的已成功读回，不得新增修订效果。重复 tool call ID、孤立返回、冲突重用、重复派发或按内容跨 ID 合并均拒绝。单列原生写入数，保持模拟账本 writes 的含义。重复复算字节一致且零写入。 |

### B8b 第 4 项 · Master 独立决策门

**未获明确批准，默认不实施准入变更。** 是否仅对新域中上表全部可证的内建工作区首次创建，允许 `file.write` APPLIED 通过这一项效果核验，属于隔离策略变更。须先记录 Master 对此具体范围的明确决定、版本和适用条件。计划复核通过、默认实施授权、文件内容吻合或未回复均不能代替决定。未批准或否决时跳过第 4 项，不编写放行分支或可切换开关，其余包可独立交付。若明确批准，在第 1–3 项之后单独实现和验收，变更冻结的判据版本并重验相关路径。该项不授予写权限、恢复、评分或提升通道。覆盖写、外部目录、人工或自定义授权、未知结果后核验、任何未决外效或缺证仍阻断。任何决定均不改变 Tx1141 或 W01–07 的原判。

### B8b 验收

**验收。** 用实际隔离 Core 写入和同 ID 重读验证只读核验成功、原生效果计一次。未批准时即便证据齐全仍断言 EFFECTS 阻断、safe=false、零后继。仅批准第 4 项后，另证完整首写可通过该单项且移除任一条件即拒绝。用无文件对照验证其余门禁可独立通过。四个 shell 分别单独失败、全通过、仅文件失败、混合未决，改变操作顺序仍定位全部阻断。逐项破坏上表、启动回执、授权、终止和 H2 引用，包含摘要重算后语义仍矛盾的副本。缺证、无关未决、伪停域、并发变动、跨代次拼接、追加效果、暂停恢复时清单漂移必须拒绝。核未启动但组仍在、无可信 PID、探测权限不足及迟到 ready，均不得产生伪停机或准入。复验有效待审、world、模拟工具、严格与诊断不能互换。

## I8 · 验证、冻结与退出

- 每包独立会话，调度逐包验收。B8a 与 C8a 可并行。B8a 后且 C8a 回执合同就绪再做 B8b，共改 isolation.ts 必须串行。B8b 先用原锁与夹具，可与 C8b 并行，真实新回执交 I8。C8c、B8a、B8b 验收后 I8 独占集成。跨树 PG18、进程故障、Lima 和控制器串行。只用非部署检出、无凭据隔离设施。本轮不改模型、记忆、预算、退避、任务规则、P 变体、评分、CI 时限，不重构或调优。
- 核干净准确 S、分支、七档、新模拟 cold 128000 的 closed、配置及报告。仅 I8 同步 `sut/secretary-v3`、`sut.v3.lock.json`、`v3/source.ts`、`formal/host/core.ts`、`examples/formal/{item-1,core-matrix}.json`、`measurement-formal-p4` 与 `measurement-v3-f` 断言。保留 v2 和递归 Pi。执行版本变化重新冻结并复验，核公开前规范远端可递归取回 S。同步 [手册](../formal.md)、[英文](../formal.en.md)、索引与回执。
- 干净 B 运行 `npm run check` 和 `node --import tsx --test --test-concurrency=1`，展开 `test_case/offline/benchmark/measurement-formal-{isolation,retry-host,secretary-recovery,secretary,window,diagnostic-policy,diagnostic-fault,h2,h6,h6-fault,p4}.test.ts`、`measurement-v3-f.test.ts`、新增及受影响的封存、导出和重建用例。独立新域用无凭据回环脚本端点、实际适配器和 `npm run benchmark -- formal …` 覆盖首写及重读、就绪前失败、资格前拒绝、合法重试与失败停域，核停续及双禁重建。必要的故障注入仅限测试。分列真实 CLI、原生、夹具覆盖与 NOT_TESTED。无法取得正例不得宣称通过。全部为 FIXTURE_ONLY。
- 历史核验仅用隔离只读副本，禁网且 `BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1`。按原版本、独立摘要和清单核 W06、W07 两套原版 P 与 S 封存、父链和首错。W07 核 119/119 操作清单、5483/5483 证据清单及 1611 笔 Core 事务，原版 `formal window-report` 保持退出 1、不可续、无选窗。P8 对照分析另列，不修改原报告。`window.ts` 85–101 的提交约束随锁改变，旧报告用原冻结读者，禁止扩展可执行白名单。验证 W01–07 不可再派、旧证据不能获得新资格。私有副本不启动，旧域不补写，不补跑 P。
- 保留各次命令、版本、原始退出、首错、清单摘要、缺测、复测及停域证明，只公布脱敏结果。误放、漂移或多派立即停相关链，保留失败域与原件，撤候选并成对还原此前已验代码与锁，不回退数据、不重派。新真实 W、业务准入扩展、实测与派发另由 Master 决定。

## 本轮记录

**R1 · CHANGES_REQUIRED。** 本机 Claude Code 复核 Core `9e9ff8f2e88bdbc674e66b019da3995b32e56410` 和 benchmark `634b3e40445692004682de3df72b2ca6381fe492` 的双语方案、所附差异与片段，私有原文 SHA-256 `c0d6967570d5c5001711ff0696ff52d2dbd249b92c3f07353893235390c76c1c`。未看完整包装器、状态表、Store 提交冲突语义及资格与恢复源码，未运行测试。

**R2 · PASS_PENDING_CI，仅计划回审。** 本机 Claude Code 核对 Core `36e40d8a4a566588e1ba12830fb6407d3e28f5c3` 与 benchmark `b5a3f43488b802d1b6c34b88328740222fcd9e6f` 相对 R1 的修订。私有回执原文 SHA-256 `8c3d340d99357c39c54ec28168e33cc3c8f0b680bfded4c829258119c6f409d2`。仅查阅所附双语计划、差异和源码片段，核对命令写端、状态枚举与模式、同步提交条件、决策门和分包依赖。未见 `catalog.json`、`opportunity.ts`、`recovery.ts` 全文及 `inspectProcess`、`persistStop` 实现。未运行测试或读取运行域。

R1 三项阻塞已在计划层解决，未发现新增阻塞。

1. 准备就绪前包装器退出，经唯一写端证明未尝试交付才可认定 FAILED/NOT_APPLIED。无 ready 身份时组停默认 UNCONFIRMED，已创建的本次 detached 组只有独立探测明确不存在（ESRCH）才可记 STOPPED。
2. 受保护收尾纳入 `authorization.ts`。最后一次异步后同步核验预期修订并整笔提交。不得先单独提交停止，正常存储下不得遗留 DISPATCHED。
3. B8b 第 4 项单独等候 Master 决定。尚未获准，默认只读核对，APPLIED 文件继续阻断，不实现放行分支或开关。Tx1141 及 W01–07 原判不变，不重派、不开新真实 W、无自动后继。

**采纳的非阻塞实施建议。** 缺 ready 身份时，pid/pgid 仅记私有回执，禁止向 `Operation.process` 填入不完整身份。以可证未创建子进程的同步 spawn 失败，或无 child.pid 且有明确创建失败证据（如 ENOENT）等可核情形固定测试，单有 error 或无 PID 均不够。以包装器 exit 为退出观察，管道尚未 close 不得误记启动超时。两者均不能单独证明组停。

**仍待实施后验证。** 迟到或重复 ready 无新增 RUNNING 或重复结果，ESRCH、EPERM、组仍存活和无可信 PID，同修订争用与提交前后崩溃，C8b 父执行阻断、B8a 逐项变异、未批准时 B8b 的 EFFECTS 阻断、Linux 与 macOS 分列结果及 I8 历史只读回放。实施独立复核与 CI 尚未进行。

按 Master 授权进入实施。后续双语复核处置和构建证据追加到 `evidence/issue8-formal/` 并互链。调度整体验收后独立复核两仓准确 HEAD。现行 Benchmark correctness 的 Ubuntu/macOS、continuation 矩阵、配套 Core Verify、PR CI、Master 终审及合并授权、合入后 CI、issue 关闭分列。

### R2 后的 Master 决定与 B8a

R2 当时默认拒绝，保留上文原始审查结论。调度确认 Master 针对“文件首次创建的隔离准入属于实验规则变更，仍待你决定”回复“确认，可以做修复”。仅批准 B8b 第 4 项所述的新版本、新域、完整证据下的内建工作区首次创建。B8b 需在第 1–3 项之后另行实现并冻结判据版本，再单独验收。B8a 未改文件准入。原判、派发和后继权限不变。

[B8a 构建与测试](evidence/issue8-formal/P8-B8a.md)为无凭据离线夹具结果。[B8b 构建与测试](evidence/issue8-formal/P8-B8b.md)记录第 1–3 项的完整证据拒绝和随后独立提交的第 4 项有限首写准入。I8 另验准确锁上的原生采集与派发、真实控制器及历史只读回放。
