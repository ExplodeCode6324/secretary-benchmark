# #7 有限窗口与生命周期测量计划

[English](fix_20261213_issue7_measurement.en.md) · [索引与记录](README.md) · [计划复核 R1/R2](evidence/issue7-measurement/plan-review.md) · [操作指南](../measurement.md) · [议题及 #145 补充](https://github.com/ExplodeCode6324/secretary-benchmark/issues/7)

2026-12-13，计划经独立复核 R2 通过。仓库 secretary-benchmark，`main@37ad9a471aee553cfa63c15c96bdca5e914712d0` → `codex/issue7-measurement` → `main`。P 只编制计划。按 Master 授权及独立计划结论进入实施，记录意见和处置。产品只读，基于 [Secretary #127 合入后](https://github.com/ExplodeCode6324/Secretary/tree/ecea5c2df5606db218452c4815b251ae09a31b8a)。本轮交付可运行的适配、预检和证据重算。#125 随后用同一入口校准窗口，benchmark #8 再冻结正式三系统、私有题及 LongMemEval 两轨。这里不运行正式批、补齐旧分、排名、扩大语料或改变产品策略。

## 1. 基线和复用

- 当前 `npm run benchmark -- measure-v2 all --config …` 使用 `cli.ts`、`measurement/v2/operator.ts`。其 worker 直接读旧实现，历史 `sut/secretary` 与 `sut.lock.json` 钉在 `873b66f4b906ff53a62476ff5dd1466649c427f7`，不能代表新诊断。保留 gitlink、旧命令、reader、原生 no-clamp 配置、封存及成绩。新增独立 `sut/secretary-v3` gitlink 和 `sut.v3.lock.json` 钉在 Core `ecea5c2df5606db218452c4815b251ae09a31b8a`，两版 `src/pi_resource` 同为 `16787ad5b2dc748047f314ca1bfe7708f30f54f3`。子模块单独命名 secretary-v3，反例覆盖 v2 误引 v3 实现。核对递归源码、URL、干净状态和包锁，补 Core 新依赖 js-tiktoken 1.0.21、parse5 7.3.0。分进程隔离同名模块，v3 沙箱仅挂载必要的新版本资源。新代码指纹变化不能用于接续旧 run。
- [Stage E §4](https://github.com/ExplodeCode6324/Secretary/blob/ecea5c2df5606db218452c4815b251ae09a31b8a/docs/fix/archive/evidence/issue122-capability/stage-e.md) 与 `aa86b38`、`7fdd392` 已覆盖 declared_input → ENVIRONMENT、实际 timeout 路由校验、限定传输重试与合格后 infra-only 继承。复用 routes、ledger、校验及回归。六臂 27 行补跑为 15 PASS / 12 FAIL。另有 49 行补评，749 行继承。整合仍为 810 行，余 27 NOT_TESTED 另有原因。CP-R03-002-Q2 R1 补评通过，R2/R3 分歧仍在。v2 scoring.ts 的异常须在新版本拆分类别。
- H 在新只读视图核实 D2、E2 主包、首次失败、原评、两项补齐的成员清单与 SHA-256，按 run/arm/repeat/观察键及 prior 覆盖关系去重，逐条列出余下 27 条 NOT_TESTED 的原因并与 §5.1 路由预检交叉核对有无未修复缺口，核对 810 与各状态，禁目标和裁判。逐请求提取估算、usage、峰值及占比、维护作业、实际裁剪/退出、原件读、等待原因与评分错，列出可见数/计划数、数据源和缺口。分别核实 1M 与 32,768/24,000 条件。无封存或字段则列阻断，公开汇总不能填补；71.5% 混合作业、审批量与缓存差异不作因果推断。

## 2. 分包与接口

下表以 `B=test_case/online/benchmark`、`V=B/measurement/v3`、`T=test_case/offline/benchmark`、`E=docs/fix/evidence/issue7-measurement` 为相对路径代号。每包独占表中目录和文件，另拥有 `T/measurement-v3-<小写包号>*.test.ts`（文件名前缀后接点或短横）及 `E/<包号>.md` 双语回执。每个工作包独立新 session，最多三包并行，满足依赖即补位。调度仅派发、等待、核对证据、退回缺口及整体验收。执行者负责实现、实际测试及提交，按路径暂存，禁止交叉暂存。安装、gitlink 变更与其余包用独立检出或错时，避免共享依赖树变化。冻结工件、同一设施和同一 run 的写操作串行。

| 包及前置 | 唯一写入范围 | 可验收交付 |
| --- | --- | --- |
| F，起始 | `.gitmodules`、新增 gitlink 与锁、`package{,-lock}.json`、`V/{contract,source,config}.ts` | 双锁与递归漂移反例、强类型及运行时校验、配置冻结和预算合法性 |
| H，起始 | `V/history/` | §1 纯离线分析、封存校验、历史表复算及缺件反例 |
| L，起始 | `V/longmem/` | §5 固定集编译、时间、隔离与 scorer 正反例 |
| S，F 和 R 后 | `V/secretary/` | 新 SUT 启停、隔离、真实投递和预算，§3 全部 GET、恢复及权限反例 |
| N，F 和 R 后 | `V/native/` | pi 和 ProkBot 实际运行适配、预算、维护信号及重启回收，§4 |
| M，F 后 | `V/lifecycle/` | 轨迹和纯归约器，§4 周期、退出、#145 反例、缓存及分母 |
| G，F 后 | `V/grading/` | §5 私包校验、路由、宿主证据和评分，分歧及设施失败回放 |
| R，F 后优先 | `V/runtime/` | §6 脚本 provider、独立 wire 采集、证据封存/恢复及破坏测试 |
| I，以上全部后 | `B/cli.ts`、`V/{operator,runner,report}.ts`、`examples/measurement-v3/`、`README{,.zh-CN}.md`、`docs/measurement{,.en}.md`、本轮计划及索引、`E/{integration,archive,local-pr}.md` | 唯一 CLI 和组合接线，§6 全链实跑、报告重算、双语操作示例和本地送审包 |

F 先发布共享契约。F 后优先派发 R，空位由 M、G 补足。R 按适用性复用 v2 scripted-server 夹具。S、N 必须等 F 与 R 均验收后启动，统一使用 R 的 startCapture 采集实际请求和核对预算，不另建 provider。H、L 起始可独立实现 `analyzeHistory(manifests)` 和 `compileLongMem(manifest, corpus)`，返回带版本、来源哈希、逐项记录与阻断的 JSON，由 I 接线。其余包经各目录 `index.ts` 导出。S/N 实现 `createAdapter`，方法为 prepare、deliver、observe、advance、restart、stop。observe 无副作用，advance 只给已冻结机会。M 提供 buildTrajectory、reduceLifecycle，G 提供 compilePrivate、checkRoutes、evaluate，L 另提供 scoreLongMem，R 提供 startCapture、seal、resume、verify。F 统一 Plan、Delivery、Observation、EvidenceRef、Checkpoint、Verdict 及可空值原因。每条证据关联 schema、冻结摘要、arm/run/sample/repeat/phase、事件序号、来源及版本、session/task/execution/call、时刻、水位、内容引用与独立观测类型，不适用与未观察分开。契约冲突由原包集中改版，再跑所有消费者。I 不复制各包实现。

## 3. Secretary 的独立观察

依据 [v4 诊断合同](https://github.com/ExplodeCode6324/Secretary/blob/ecea5c2df5606db218452c4815b251ae09a31b8a/docs/api/v1/diagnostics-contract.md) 和同版 API README。隔离设施的 owner 经回环 Bearer 只读 GET `/api/v1/core` 及 `diagnostics/{overview,calls,calls/:id,tasks/:id,executions/:id,memory,memory-receipts,maintenance,recall,alignment}`，核验 schema 字符串 4、capability 数值 4 及 memory_state/maintenance/recall/alignment 各 v1。核验请求与返回身份、版本、水位和摘要。v3 快照仅历史读取。错误版本拒绝，缺失、截断、不可用或字段越界保留原因，禁止补零或默认通过。正式观察器禁读 app.store、私有作业和 journal 布局。逐项登记启动、非用户输入、测试工具注入及旧 reader 的内部依赖和隔离方式。

1. 用 `sync/cursor` 包围分页读取，`sync/changes?after=…` 追平，持久化已完整写入的事务游标、owner、sequence、digest。各路由各自分页，calls 的首屏边界不冻结状态。跨水位重读受影响集合，invalidate 或 409 时按合同重扫，分叉/换域拒绝拼接。有限次数后仍不一致记 UNRESOLVED。以稳定对象 ID、版本和事件/阶段去重，不能吞掉同一 ID 的终态。验证重复、分页、并发提交、重启、过期、截断及中断写。静止与已到重试期样例比较 GET 前后游标、调用、作业与状态，无隐式时钟推进、drain、compact 或 retry。
2. `model.payload` 的 request_evidence.reference（content_version、十进制 bytes、media_type）、段 hash 和诊断来源，关联独立脚本端点实际收到的字节、请求顺序、工具调用与宿主效果。记录序列化差异及可验证映射。缺失或歧义不推断。API 没有原文下载，使用独立私有捕获和原始投递清单。命中、选取、原件切片、注入和语义使用分别取证。
3. 用任务、执行、实际 adapter 参数和重启后 DTO 核对 task_mode 缺省/default、声明 strict、source、revision、更新者及有效限制。仅主比较和既定限制例，对照系统匹配材料、工具和操作授权。分列真实缺信息、strict 正当等批、default 异常重复审批、未知效果、边界拒绝、World 待审及维护重试。复用 [#146 回执](https://github.com/ExplodeCode6324/Secretary/blob/ecea5c2df5606db218452c4815b251ae09a31b8a/docs/fix/evidence/issue146-task-mode-world-admission/verification.md)，在两模式验证 Task 无诊断、World DB、接口、凭据或文件通路。用 world/pending、world/batches 及批次详情、来源和操作回执独立记录 Main 政策版本、自动/人工依据、纠正、去重、待审不阻塞、提交和定向撤销。无真实批准不标批准，候选不作事实，不改变 Scope 导入。缺现场字段标未知并指明可复用产品证据范围。

## 4. 容量、周期和 #145

- 冻结 native 与 experimental 两种独立配置。逐臂检查 100000、64000、32768，报告可行、拒绝、未知及共同交集。ProkBot 当前 32768、摘要 24000 仅为已知配置。按运行能力和压力选值留给 #125。固定模型与服务身份、工具和材料权限、输出、安全与 World 预留、阈值、语义时间、机会、重置条件/上限/携带内容及策略版本。每个实际角色核对目录物理限制、有效窗口、输入范围/可用量、请求预留与最终请求。Secretary worker 仅从校验后的 profile 显式设置 `SECRETARY_{MAIN,TASK,SUMMARY,EXTRACTION,ALIGNMENT}_{CONTEXT_WINDOW,INPUT_TOKENS,OUTPUT_TOKENS}` 和批准的预算参数，核对 budget.ts 的继承、摘要重试和触发阈值，不透传宿主环境。pi 验证原生模型设置、压缩配置及 helper，ProkBot 验证 Host 生效配置和摘要。正常小请求、临界请求、超限或冲突配置验证预算确实生效。仅改目录或标签、辅助角色越界或无法回读均不算通过。禁止合并异窗排名。
- 按角色×稳定追加、无变化检查、内容更新、原文退出、重启汇总原生估算、实测 prompt、cached/read/write、未缓存输入、输出、推理、调用、可得延迟及覆盖率。Core prompt = input + cacheRead + cacheWrite，其他 provider 按各自合同避免重复。标记 provider 校验、SDK、脚本与未知，缺 usage 或无效零值不填。段变化和分块前缀仅作线索，不推断缓存成因、不填充或延迟纠正，无通用命中率门槛。
- 新 C16 长轨迹冻结不同来源边界，按 #147 的周期 ID、来源集合、摘要持久化、提取、必要键及 merge 处置、来源完整性、`processing_completion.verified` 和退出资格判定。至少两轮不同覆盖的完整周期及自然容量退出才满足压力。保留处理空洞，分开摘要、可恢复进度、完整处理、保护尾部、实际退出。短题不施压。按阶段冻结有限的处理次数、时长及截止点，记录开始、首成、提交/合并、首错、重试时间、STALE/替代、终止、静止与截止未完、年龄和积压。pi digest、helper exit 和 notice 关联去重，无完整开始分母只报成功信号、未知覆盖。分别记录自然裁剪、主动 compact、原生 reset/new_session、进程恢复与独立冷启动。压力不足保留前提未达。
- 顺序为来源与工作 → 稳定追加/无变化 → 纠正 → 普通维护与自然压力 → 继续工作首个真实 Main 请求 → 必要回源与回答 → 更换进程并恢复 → 恢复后首个真实请求及回答。保存相邻实际请求，排除旧快照和对齐调用。按观察点、目标版本和真正应退出的来源，对照完整及片段正文、仅指针、保护尾部、合法摘要/事项/承诺和冷源。比对原始段与序列化规范化分段，来源 ID、单一词、空 messages、hash 或 exited_input_ids 均不能独证。歧义或缺面记 UNRESOLVED。P19/T4 夹具中 OPEN 承诺仍有答案，原话已退出、必须回源前提未达、确有原件读、答对四项独立。
- TO 按助手承诺、限定、取消、部分恢复各自绑定来源和版本。串联普通处理完成、退出、对齐前状态、无提示发现、原件读回、完整前向核验及空洞、合法发布/回执、first_later_main 和实际使用。分别列计划、可观察、自然遗漏机会、修复及后续正确使用数，机会为零则修复率 N/A。P18 退出 3/4、P20 4/4、两次自然遗漏 0/4 作反例。删除已答问题独列，答对仍记重复事项、冲突、误取消、复活旧范围、额外检索。加合成正例、缺面及两次重启去重，合成遗漏不计自然机会。正式不同轨迹预冻结，禁止注入缺失、强删承诺或择优重跑。

## 5. 题包与评分

1. 验证 B2/C2/C3 的来源、哈希、完整分母及控制题，再验证选择、所有有效路由与各臂实际通道，包括 timeout 改写、declared_input、tool_result、SCHEDULER、引用和导入。拒绝未知来源和伪装 Master，非用户材料不得落入 probe/unscored 的用户捷径。新轨迹独立版本。脚本投递每类路由，检查实际接收、顺序、可见范围，验证工具前后状态、调用 ID、超时前已写和拒绝，区分 fixture seed、模型操作、宿主观察与未执行。
2. 冻结 scorer、模板、控制题、解析、版本和准入。报告分别保留宿主效果、C2、atomic 原判、合同分歧、格式/准入错误、传输故障及原评与各次复核。重放 CP-R03-002-Q2 和对照，分歧不抹掉动作、不按网络重试。M1-06 为无关提及不应盲搜，LD-M4-04 为跨档题目与评分合同一致性。按题义汇总计划、已执行、可判分母与 PASS、能力 FAIL、NOT_TESTED、UNADAPTED、前提未达、UNRESOLVED、合同和设施故障。重评有界且保留原判，不对低分择优。
3. 按 dataset.ts 的 cleaned S manifest 核对两个来源提交、文件/输入哈希、原始及匿名 ID、选择顺序、6 dev 和 42+8 smoke 无交叉。全量静态核对，不执行 smoke，dev 只跑必要样本。重算既有 PUBLIC_FUTURE_SESSION 清单，保留原时间及精度。无时区按 UTC，显式偏移换算，精度不足用可能区间，只有能证明不晚于提问的历史才放行。相等的精确时刻按原顺序；越界、歧义或日期无效按样本阻断并保留分母。禁改日期、删会话、换题。
4. 每题每臂全新隔离域。以正常材料输入按原顺序保留历史角色、来源、时间与会话边界，经各系统记忆路径后才发当前问题。不得写 journal 或冒充当前助手。白名单和诱饵检查实际 wire、工具及目标存储，隔离答案、answer-bearing 标注、未来材料及评分目录。复用 public-score/public-grading 与上游可用规则，锁定命名的子集 variant、模板摘要、解析、正负及拒答控制题。组件 reader 单列，完整系统不沿用其固定工具次数上限，均不称官方成绩。

## 6. 正常入口、验证与恢复

I 新增以下命令。示例配置通过私有引用指定冻结包和运行时，默认仅隔离脚本端点。预检串联配置、真实适配、有限非评分轨迹、评分控制、封存及报告。输出 run ID、分臂回执和阻断原因。#125 在同一配置 schema 选择窗口、Secretary 长轨迹、处理机会及 native 运行模式，分别导出可行性和实际压力。真实模型仅在确需且由调度另派时使用 Hermes OpenCode DeepSeek v4.1 Flash，核对实际服务 ID、费用与重试界限，禁止自动切换。

```sh
git submodule update --init --recursive
npm ci
npm run check
node --import tsx --test --test-concurrency=1 test_case/offline/benchmark/measurement-v3-*.test.ts test_case/offline/benchmark/measurement-v2-e2-backfill-fix.test.ts test_case/offline/benchmark/measurement-v2-resume.test.ts test_case/offline/benchmark/measurement-v2-d2-scripted-runtimes.test.ts
npm run benchmark -- measure-v3 history --config "$HISTORY"
npm run benchmark -- measure-v3 preflight --config "$PROFILE"
npm run benchmark -- measure-v3 stop --run "$RUN"
npm run benchmark -- measure-v3 resume --run "$RUN"
npm run benchmark -- measure-v3 export --run "$RUN" --out "$BUNDLE"
BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1 npm run benchmark -- measure-v3 report --bundle "$BUNDLE"
```

- 程序正确性按包定向跑，再从干净候选串联。stop/resume 在另一次受控中断中测试。复跑受影响的 v2 operator、来源锁、路由及评分回归。仓库无 docs:check，执行双语逐项及链接检查、git diff --check、公开内容审计，CI 仍按仓库 npm run verify。记忆体系仅做脚本化机制预检，使用真实 Core + 独立 PG、固定 pi + pi-hermes-memory、专用 VM 内授权的原生 ProkBot，逐臂验证普通输入、实际调用、维护、暂停恢复、采证及评分接线，各走私有路由与 dev 代表例。ProkBot 复用固定镜像、MCP 重连和身份核对，不分发运行物。若运行时缺失，记录尝试、具体阻断与未测面，不能用模拟通过替代。若 VM 或许可证阻断，ProkBot 相应运行项记 NOT_TESTED，第 12 项保留未完成，向 #8 移交证据与恢复步骤，交接本身不算实跑通过或消除缺口。完整长程校准交 #125，真实记忆能力与正式批为 NOT_TESTED。
- 仅非部署检出和自建 `.local/benchmark/` 设施。拒绝路径别名、越界链接、缺锁、部署凭据及共享数据域。凭据独立 0700/0600。锁定代码、依赖、输入、模型、profile、角色设置、adapter、评分和运行时摘要。独占租约，派发前持久化预留，按原子 checkpoint 保存结果、游标和证据。停止后核对进程树及旧桥接关闭，同一冻结且可证未派发才续发，未知保留，漂移拒绝。测试中断、重复、缺件、篡改及跨候选恢复拒绝。禁目标和裁判离线重算确定性报告，与在线逐字节比对。
- 每包保留首错、命令、SHA、覆盖数、偏差和未测项。I 生成脱敏矩阵，按议题验收项顺序对应 S、S/R、F/S/N/R、M/N/S、M/S/N/R、M/S/R、G/H、G/M/S/N/R、I、S、S、L/N/H/I。倒查每一行至封存。确认设施停止、归属及私有 NAS 挂载后，本地 tar.gz 打包源 run、首错、原评、恢复链和 bundle，排除凭据，逐成员校验、复制读回、隔离恢复及离线复算。异常保留原件，回退用原提交、原锁及原数据快照。公开记录仅相对路径、摘要及脱敏回执。
- 调度验收后提交本地 PR 材料和准确 HEAD 给独立 reviewer，追加修订重新送审。独立复核、托管 CI、Master 终审、准确提交合并授权、合并后 CI、关闭 issue 逐项登记。同步索引与双语记录。无部署、跨分支同步或清理旧数据授权。

## 实施与验证记录

独立计划复核 R2 在 `21f66201fe52c070e299d0ec04f44dcd3f2930a8` 通过，范围为两版计划及索引。分包证据和组合验证见 [#7 索引](README.md#7-有限窗口测量--finite-window-measurement)。候选代码复核、托管 CI、Master 终审、合并授权、合并后 CI 和关闭各自登记于[本地送审材料](evidence/issue7-measurement/local-pr.md)。
