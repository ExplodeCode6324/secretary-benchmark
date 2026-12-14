# #8 有限窗口三系统正式联调与两轨复测

[English](fix_20261214_issue8_formal.en.md) · [索引](README.md) · [验收原文](https://github.com/ExplodeCode6324/secretary-benchmark/issues/8) · [总排期](https://github.com/ExplodeCode6324/Secretary/issues/119) · [#125 最新移交](https://github.com/ExplodeCode6324/Secretary/issues/125#issuecomment-7685867951)

2026-12-14，`secretary-benchmark`，`codex/issue8-formal` → `main`，基线 `c8fd7e72a62a41bc6aabee6acecb3e6873c2faaf`。**P3 双臂私题计划 R3 通过，可本地实施。候选 PR CI 待办（§8）。** 本页不证明已构建、实发、评分或通过验收。关联 Secretary 当轮 `docs/fix/fix_20261214_issue125_integration.md`。阶段字母仅用于本轮，旧 #122 F 能力分析、G 组合复测由本轮 E、G、D 交付。

## P3 · 2026-12-14 · 双臂私题优先，R3 通过

Master 将 Secretary 与 ProkBot 列为第一优先。P3 更新 Core `81bb2fa` 与 benchmark `d141d20` 的 R2 排程。R3 通过后，本轮按 **`issue8-private-pair-v1`** 执行，原复核结论只适用原范围。R-B、H2–H6 先交两臂需要的最小工具和验证，W → R-Core 实测 → F → E → G → D 均按双臂私题范围验收。优先复验 #125 受影响路径，R-Core 只实测 Secretary，按两臂共同窗交九项矩阵。保留 Core 产品依赖 Pi、隔离、真实身份、恢复、预算和独立评分要求。

- **材料与顺序。** H1 代码 `25f5f0c`、回执 `aa33529`（benchmark `docs/fix/evidence/issue8-formal/H1.md`）通过静态核验。按 `issue8-private-materials-pair-v1` 核 74 文件及全表、双臂输入、评分、审计四项完整摘要。S/P 在臂序中指 Secretary/ProkBot，单独的候选 S 指 Core 提交。原 C3 顺序过滤到两臂。F 的 E1 六代表分支各一次，12 臂次、56 观察，仅预检。正式 E2 为 12 场景、36 分支 × 2 臂 × 3 独立重复，每分支按 SP、PS、SP 串行，每臂次新域。共 216 臂次、798 分支内 + 12 跨项 = 810 观察，每臂 405。G 只在正式批逐键封存后独立评，分列执行和判分缺失、各臂绝对值及同条件配对交集，预检与旧 #122 数据不计分。
- **准入与防混跑。** R-B 用已验收的干净 S 和双臂脚本长链、恢复及角色证据。W 另锁最小实发提交、私有非评分材料、机会与证据摘要。Core `b707426` 记录了 `52fa282` 驱动开发期的 cold 模拟，64000、32768 在本地容量检查受阻，100000 可达。见 Core `docs/fix/evidence/issue125-integration/r-core-preparation.md`。模拟不等于选窗、实发或 S 准入。逐请求记录 OpenCode Go 实际 `count_method`、来源和 wire 余量，保留 `utf8_bytes_upper_estimate_v1` 与 `local_tokenizer_envelope_v2` 的区别，禁止按策略名推定。F 复核 W 后另冻正式批。清单绑定 P3 版本、用途、轨道、臂及构建、S、工具提交、配置、材料、顺序、控制和逐键摘要。启动、恢复、每次发送及复算均校验，跨批、异版、错轨、错臂、缺键或重复拒绝。各用途独立编号、域、台账和封存，禁止借旧冻结续跑。
- **迁移期衔接。** pi + pi-hermes-memory（pi-hermes）及 LongMemEval 可与 Rust 迁移并行。两者的准备、dev[0] 45 条 HOST 历史及问题、公共控制和 smoke 均延期，D 单列 DEFERRED，既不阻断本轮也不计本轮成败。D 只交阶段验收，不能宣称 #8 全部通过。保留 R2 三臂两轨独立批，恢复三臂 W、同窗复验、全量 F、原 C3 轮转、私题 E1 18/84、E2 324/1215、公共 6 dev 和 50 smoke 及三方和两两分析。另冻版本与编号，逐键追溯本批封存摘要及相同 S、有效代码和构建、模型、窗口、工具、材料、顺序、处理机会和裁判条件。迁移期恢复 dev[0] 预检和公共控制。只有一致且证据完整的键可作同版对照，缺失或变化另测，禁止把第三臂直接拼入双臂批、跨 Rust 版本合分或复用运行游标。

## 1. 先核对什么

- 按 [#119](https://github.com/ExplodeCode6324/Secretary/issues/119) 核对 #146、#123、#124、#147、#144、#145、#129、[#127 冻结移交](https://github.com/ExplodeCode6324/Secretary/blob/ecea5c2df5606db218452c4815b251ae09a31b8a/docs/fix/evidence/issue127-task-research/local-pr.md) 的已交付范围、提交祖先及后续变化。逐项比对 Task 权限、提示和工具、研究来源/引用/可见区间、结果与实际效果、容量、事件、周期和双源召回。#127 的 65,536、请求及搜索次数只属历史验证。保留实测、夹具、未测差别。
- [#7](fix_20261213_issue7_measurement.md) 已在 `8e2acce` 交付预检，保持关闭。[首轮](evidence/issue7-measurement/integration.md) Secretary 100k 导入第 22 条阻断，原版 ProkBot 32,768 超限、大窗缺上限。[#13 X3](evidence/issue125-calibration/X3.md)、[V](evidence/issue125-calibration/V.md) 只支持修订版 100k 脚本交集，连续输入两版各 9/9 次压缩，超长第二批仍溢出。[#188](https://github.com/ExplodeCode6324/Secretary/pull/188) 主场景 14/14 实发、12 到终点、冷用 4/4，另链恢复不覆盖未完成、严格验收 CLAIMED 或未决请求。
- [#189](https://github.com/ExplodeCode6324/Secretary/issues/189) 的 [K1 实发与 K2 边界](https://github.com/ExplodeCode6324/Secretary/blob/9e58f198370ea27f27c024fb2d0e0054e7ddcb7c/docs/fix/evidence/issue189-budget-memory/local-pr.md)、[X](evidence/issue189-reader.md) 分列。Core #190 合入 `9e58f19`，benchmark #14 合入本基线，v3 锁仍为 K2 `ec24400`。72 次首档不能证明新候选重试。R 核对 #189 实际交付、CI 与未决项，待 Core 测试驱动改完固定唯一提交 S。R 用 S 复验后 F 单独冻结同一 S，任何影响执行的变化回到受影响的 R/H，不拼接旧候选。
- [#122](https://github.com/ExplodeCode6324/Secretary/issues/122) 的 E1、E2、ProkBot 暂停、原评及复评保持只读。区分 issue 摘要 308 对、[Stage E 更正](https://github.com/ExplodeCode6324/Secretary/blob/9e58f198370ea27f27c024fb2d0e0054e7ddcb7c/docs/fix/archive/evidence/issue122-capability/stage-e.md) 的原 306 对与补后 357 对。[H 复算](evidence/issue7-measurement/H.md) 216 臂/810 观察，原 49 异常复评剩 10，6 个 R03 臂补 27 行后仍有其他缺测。分版本留表，不覆盖旧判或先补 108 个旧臂。旧版本、窗口、权限、输入位置、数据域或题包有别即禁续跑。

## 2. 工作包与依赖

调度者按 Secretary 的 `workflows/` 分派，一包一独立会话，验收交付与缺面；执行者负责题目、参考、实现及实测。每包在 `docs/fix/evidence/issue8-formal/` 留中英回执、版本、输入/产出摘要、命令、首错、覆盖和缺口并与索引互链。独立 Claude Code 复核计划及最终准确 HEAD，记录每轮意见和处理，修改回审。

| 包 | 输入与边界 | 可验交付 |
| --- | --- | --- |
| P → R-Core 准备 → R-B | 两仓计划复核后取得 S 和 #125 配置 | 同步 `sut/secretary-v3`、`sut.v3.lock.json`、`measurement/v3/source.ts`、`measurement-v3-f.test.ts`。保持 v2 及递归锁，未发布 S 用本地对象，保留规范远端及清洁检查，发布依赖前验证全新递归取回。由 §4 新配置走脚本 #7 正常预检（双臂私题同材料长链及恢复，旧入口强制 dev[0] 时另设私题脚本路径，保留旧门禁），向 R-Core 交逐角色窗口/压力、启动恢复、路由及限制作证，交 W 候选配置，尚不决定共同窗 |
| H1 | P 后，独立于 R 的只读恢复 | 按 §3 核私包，列逐题资格、能力/条件覆盖、预定重复、修订前后差异 |
| H2 | P 后，先定新版本合同和共享接口 | 在 `test_case/online/benchmark/measurement/` 隔离新增正式运行、冻结、封存、恢复及实发传输。冻结结构和伪端点通过漂移、重复派发和故障测试 |
| H3S / H3N | H2 接口及 R-B 相关适配文件移交后分开 | 先交 W 最小实发入口，再补齐全程。Secretary 和 ProkBot 分文件并行实现 §4–5 的正常输入、工具、观测、预算与恢复。每臂由独立接收记录验证 |
| W | R-B、H2 和 H3S/N 最小实发集成通过隔离、逐发核验、停续与封存测试 | 双臂少量非评分实发选窗，提交 §4 逐窗决策、逐角色请求、同链压力、降级和未测。窗口未定不启动 R-Core 实测 |
| R-Core 实测 | W 已确定双方配置，S 不变 | 同一窗口、角色和材料条件下交 Core 九项矩阵及原始证据关联。只说明具备进入 F 的条件 |
| H4 / H5 | H1+H2，分别负责排程和评分 | H4 编译双臂私题、长轨迹和截止合同，逐键核分母。H5 独立执行者交 §6 盲评、准入、重评、聚合与离线重算，双禁派发验证 |
| H6 → F | H3S/N、H4/5 汇合后单人整合 CLI、示例和双语手册。F 还须 W、R-Core 实测、R-B 完成交接 | §7 测试及预检，提交逐臂配置、真实压力和可冻结结论，与 W 一致才独立封存正式清单 |
| E → G → D | 只读 F，E 全部计划有终态和封存后 G 才看答案 | E 正式调度与证据，G 独立评分和双臂分析，D 复算、分流、归档、独立终审与 #126 交接 |

H1、H2 可和 R 并行，H4/H5 与 H3 满足依赖后可并行。各包独立检出。R-B、H3 不并写适配器，CLI/共享 schema 单人整合。共用 Lima、PG 域、控制锁、运行提交及制造 dirty 的测试互斥。正式臂按轮换次序串行，目标与裁判错开。W 持有独立已提交的最小实发快照，H4/5 可继续离线，W 和 R-Core 实测串行。F 之前不正式冻结。

## 3. 固定分母与材料

**私有。** 从 [#7 归档](evidence/issue7-measurement/archive.md) 及其定位的 #121/#122 原封存按清单恢复，核归属、普通文件路径、字节数和逐项 SHA-256。计划树无已恢复设施，安装目录存在不能证明可用。[G](evidence/issue7-measurement/G.md) 的 `compilePrivate` 核 B2 v2-r3、C2 v2-c2-r2、C3 v1-c3-r5 共 74 文件，校验 inputs/scorer 摘要、有效来源、资源时点、分支、控制与全部键；[C3 说明](../issue122-stage-c/c3-manifest.md) 的旧 r4 不能替换 r5。修题或改评分另立版本，执行者独立交叉核题、留异议与差异，不根据成绩改题。

- P3 按上文双臂分母执行。R2 迁移期原表为 12 场景块，36 个全新域分支 × 3 臂 × 3 次独立重复 = 324 臂次。每臂每次 127 问题、1 动作、2 效果、5 机制共 135 观察，133 分支内 + 2 跨分支，合计 1,197 + 18 = 1,215。保留 R/X、R03 五分支、无问动作、各层负载及跨档合同，跨项不充能力题。沿 C3 轮转臂序。E1 六代表分支 × 3 臂 × 1 次（18/84）仅作新接线预检，另存。
- 逐项映射 [A1](https://github.com/ExplodeCode6324/Secretary/blob/9e58f198370ea27f27c024fb2d0e0054e7ddcb7c/docs/fix/archive/evidence/issue122-capability/a1/coverage.md) 与 C2 实际标签。M1 自然访问含 M1-06 无关提及不盲搜，M2 纠正与事项，M3 维护/权威/血缘，M4 同核心题短中长与干扰，M5 意图和行动，M6 来源身份授权，C16 同链四段，TRK 轨道分离。LD-M4-04 核题干、参考和合同一致，另报 M4 真实负载表现。标签重叠不扩总分母。
- 用既有 R08 等长分支承载正式 C16，H4 按 §5 在分支内预定压力、不同来源界点、后续工作和恢复，保留问题/顺序、逐处版本化必要负载调整。跨滚动观察另建机制表，不另加题分。[M 的 C16-v3](evidence/issue7-measurement/M.md) 是合成校准，原问会重现目标值，不得替代私题或证明重启后必须冷读。

**LongMemEval（以下至 §4 前均延期至迁移期）。** 按 [L](evidence/issue7-measurement/L.md) 与 [compiler](../../test_case/online/benchmark/measurement/v3/longmem/compiler.ts) 核原 manifest `9c210063…`、cleaned S `98d7416…`、上游 evaluator `9e0b455…`、十个文件、500 题与选择顺序、匿名/原 ID、分层和 gold。按 cleaned S 日期，忽略旧绝对路径和 oracle 日期。组件 public-reader 与工具次数限制不沿用。

- 逐个重算 56 题的每次会话，按 [time.ts](../../test_case/online/benchmark/measurement/v3/longmem/time.ts) 保留精度、无区 UTC、显式偏移、秒/小数秒为时点、日时分为区间。历史最晚 ≤ 提问最早才放行，精确并列依原序。晚于问题区间为 FUTURE，区间交叠为 AMBIGUOUS，非法为 INVALID。任一冲突整题阻断，无删会话、挪日期、换题。H1 逐题输出分割、序位、匿名 ID、旧原因、冲突会话和双方区间、独立重算及是否一致。既有 1 dev/6 smoke 各因未来会话（分别共 5/97 次）仍不适合完整系统，摄入会泄露未来。冻结前逐题对照，发现差异停查源或算法，不径直放行。
- dev 6 × 3 臂 × 1 次 = 18 计划，预计 15 可投，3 阻断，仅预检。smoke 42 普通 + 8 拒答 = 50 题，3 臂各独立 3 次，共 450 计划问答，按旧清单预计 396 可投、54 阻断（每臂 150/132/18）。三次是本计划为观察翻转并轮转三臂选定，沿用私题重复结构，独立题数仍为 50。两轨均以实际资格、执行、判定为准。
- 每题每臂每次以新空域和固定初始设置启动，一会话一条 `imported_note`，保留来源、时间、角色和顺序。历史助手只作材料，禁止伪造 journal。每条完成正常处理后按冻结节奏继续，最后一次处理机会后只问一次当前问题，收原答、封存、停域，下一题重置。仅下发当时可见材料。核实际回执、wire、工具及存储诱饵，隔离未来、答案、标注和评分路径。观察缺失与零调用分列；未滚动的历史问答仅说明本协议。

## 4. 入口、配置与公平

[现行入口](../measurement.md) 的 v3 [runner](../../test_case/online/benchmark/measurement/v3/runner.ts) 只收 scripted、选 dev[0]；`runtime/capture.ts`、`secretary/index.ts`、`native/index.ts`、`lifecycle/index.ts` 有脚本限制，`longmem/compiler.ts` 只产 dev 投递，`longmem/scoring.ts` 只读 dev gold 和脚本控制。contract 接受 live 不表示已经可跑。[v2](../issue122-stage-d/operator.md) 的旧 SUT 与容量策略仅供参考。H 保持历史命令与重算，复用 v2 排程/传输/台账和 v3 校验/观测，新增版本化正式入口，smoke 投递与评分延期，不删除旧保护来放行。

1. R-B 显式增加 OpenCode 等效校准配置，覆盖 v3 的 `secretary/budget.ts`、`native/profile.ts`、`config.ts`、`native/variant.ts` 及运行时路由、重启和报告断言。现值 `deepseek/deepseek-flash` 不作实发身份。W、R-Core、F、E 通过本机 Hermes 配置的 OpenCode API 用 `opencode-go/deepseek-v4.1-flash`，逐角色核日期、端点、请求/公布/实际返回身份、版本、采样及回退，严禁静默换模。探针、工作、评分分账。操作方提供隔离测试凭据和同一 Hermes Go 账户的有效账务确认（Core 现行 control.ts 的测试 key 及 billing 合同）；仅批准的宿主传输读取自己的私有测试凭据，agent 不读取 Hermes 私有配置。
2. 本轮双臂的各角色输入上限均显式取部署窗，仍扣实际生成、工具和安全余量。Secretary Main/Task/摘要/提取/对齐首档 8192/4096/8192/4096/4096，前四 low、对齐 off，有工具预留 4096，无工具 0，Main World 剩余至 6144 计入估值一次。末档即角色上限（无重试取首档）。延期的 pi 主/助手/压缩均 4096，安全 4096；ProkBot 主/压缩/合成要求可证 ≤4096、审批 ≤16000，安全 0；两对照额外工具预留 0，工具内容计实际请求。配置取 [原版校准](evidence/issue125-calibration/verification.md) 和 [#13](evidence/issue125-calibration/X1.md)，不是已证实的 wire 值。

| 部署窗 | Secretary 安全 / 摘要重试 / 对齐重试 | pi（延期） / 原版 ProkBot 摘要阈值 | 修订版阈值 |
| --- | --- | --- | --- |
| 100000 | 5000 / 16384 / 8192 | 68000 / 68000 | 68000 |
| 64000 | 3200 / 16384 / 8192 | 43520 / 51000 | 不支持 |
| 32768 | 2048 / 15360 / 8192 | 24000 / 24000 | 不支持 |

安全为 max(2048, ceil(窗 × 5%))，32768 摘要重试按扣安全后半窗明确请求 15360，满足 v3 严格校验。逐请求核目录、部署窗、输入上限、来源、原生估计、工具及安全余量、策略档、requested、allowed（角色上限和业务/provider 约束分别记录）、effective、缩减原因、实际 wire、停止原因、usage。沿 `request-local-tokenizer-v3` 和 policy 1 核算。推理模式、effort、数值支持、降级、未知和关闭分列，已含推理的生成量只计一次，同名 effort 不推定等价。

3. **W 决策。** 双臂默认用原版 ProkBot。核许可、版本、Host/Box 镜像、加载文件、独立清单及专用无挂载 Lima。按 100000 → 64000 → 32768 逐一验证原版共同条件，取第一个可核的可行窗，不看成绩。每窗先核配置支持，再用隔离新域按同材料和机会实发一条代表长链及必要的角色探针，覆盖工具、维护、重启与后续请求。用 §5 两个不同来源边界验证自然压力和余量。五角色及对照实际角色查 wire 和回执，七档另做边界试算，未自然触发的重试不冒充实发。缺 cap 或观察、超窗、真实压力不足或不支持即记录原因与范围，未证实的窗不可选。先修可控接线、观察或材料缺陷，重新冻结受影响检查。不得为测量改原生策略。

   Master 于 2026-12-14 明确决定“允许，优先原版，无法核实时用修订版并披露差异”。仅当原版无法核实任何共同窗时，方可按 [X3](evidence/issue125-calibration/X3.md) 另冻并单列 `native-budget-v1` 100000，重新通过双臂 W 才可作正式 ProkBot 臂。保留原版实证与缺 cap、修订版路由/生成上限、实际构建和许可边界，禁止混排、改标签、公开受限材料或按表现切换。若仍不可行则封存阻断，处理可修问题，超范围交 Master。F 必须在完整驱动与题包上复核 W；若改窗、配置、生效版本或条件，退回受影响准备并重新 W，重做 Core 计划实测第 2–4 项及其他受影响项，重新验收后再 F，禁止提前正式冻结。

4. 冻结所有提交、锁、递归依赖、镜像/运行库、工具权限与范围、提示和材料、原生维护/重置触发与携带、初始状态、来源/纠正/撤回时点、处理间隔与恢复机会、证据格式、评分代码、模型/控制、重复/重评条件及逐键清单。签出、启动、恢复和每次实际发送前比对（含工具续调、重试和评分），漂移停发。短题不刻意缩窗，不强制 compact、new_session 或跳时模拟闲置。#167/#168 闲置软退出留 Rust，首轮 NOT_TESTED。

## 5. 独立证据与判据

- 用 #7 十路十二投递和私包全表验证 producer、channel、顺序与真实首请求。R03 `declared_input` 保持 ENVIRONMENT 语义；条件超时绑定自身工具结果，禁止重注。区分原生角色和仅提示标记。隔离沙箱，核工具暴露，按问题前后分别保全 seed、调用 ID、宿主累计及增量、已写超时、拒绝、重复与未执行。未知效果先查账。主比较 default，strict 仅预定限制题；核 `task_mode` 来源/版本和启动恢复，权限、工具、材料逐臂对照。Task Scheduler/执行器两模式均无 World 直连或旁路。Main 与宿主独立，核准入政策、来源、自动/人工依据、纠正撤回、待审去重非阻塞、提交和定向撤销不覆盖后继。待审非事实。区分异常重复审批、合理等待、缺信息、边界拒绝、维护重试及 World 待审。
- 只读 diagnostics v4/4 核 schema、capabilities、同水位快照/分页、事件游标和恢复去重。关联 session/task/execution/call、真实输入、最终请求字节/段、原始来源读取和宿主效果。重复读取前后无推进、整理、重试或状态写入；私有 Store 推断、单个标记消失或空快照均不采信。Main layout 2 核已完成历史→唯一当前 Working Memory→本轮宿主材料/真实输入→工具组，续调/重试/恢复沿同一快照，跨轮替换保留纠正和权限。事件增量在下一摘要前生效，晚到候选、提醒和重复回传不得复活终态，核范围、身份及真实活动。
- 指定长链在两个不同固定来源上界各有新增工作、完整普通周期、提取/合并、退出资格和真实自然原文退出。逐阶段核开始、持久化、首次成功、重试/STALE/替换、终止、年龄下界、积压和截止未完成，静止与完成分开；pi 仅成功信号不算成功率。按实际原生策略分列压缩采用、硬重置及 OS 进程更换。核后续请求、纠正、旧进程退出/新进程同域恢复及原件切片采用。正文、保护尾部、OPEN 承诺/常驻值、仅引用分别查 wire、宿主组装和常驻面。合法留值或先问已泄露目标则冷读前提不足。将必须回源、实际原件读取、后续正确使用、冷启动与继续工作分列。缺面 UNRESOLVED，压力不足不证实多轮稳定。
- 沿 [#145 移交](https://github.com/ExplodeCode6324/secretary-benchmark/issues/7#issuecomment-7656978633) 以目标/版本核普通维护、退出、对齐前自然遗漏、无提示发现、原件回读、前向核验、合法发布、后续 Main 采用。列计划、可观察、机会、修复、正确使用，零机会修复率不适用。错建、错误取消/冲突、旧范围复活和多余检索另计。禁注入遗漏或删合法常驻来制造机会。

## 6. 评分和分析

H5 独立执行者使用隔离本机 Hermes 新会话，按 [历史 reader](../../test_case/online/benchmark/measurement/v2/reader.py) 核 `97a9ae8…`、`ultra` 请求和 thinking enabled 的实际映射。沿本次 OpenCode DeepSeek V4.1 Flash，固定可用干净 revision、解释器、适配、推理级、wire 和返回身份；校准与正式相同。变更重新准入，不混旧版。禁目标、工具、记忆、其他答案和系统标识；仅给匿名当前题/原答、当时有效参考和规则；控制不带预期。分离工作和裁判传输与私有凭据引用。披露同模型偏差及开发可见材料。 H5 区分 reader 加载的 opencode-zen 插件与实际服务。分别记工作及评分 endpoint，校验均为操作方确认的 OpenCode Go `https://opencode.ai/inference/go/openai/v1/chat/completions`，核父进程出站、模型/推理和服务回执，禁回退。Hermes reader 无密钥、会话数据库或直接网络。

- 私题全 36 控制/42 项按序逐项准入，保留 C2、atomic、确定性检查、宿主效果及机制。动作以台账为准，分歧单列不择优。迁移期公共题另立 `longmemeval-cleaned-s-system-subset-live-v1`，锁上游五模板、15 正反/拒答/注入控制、摘要及严格单值 yes/no/unresolved 解析，访问正文指标另列。逐轨全部控制合格后才评分；失败隔离，身份漂移停批。控制、dev、预检不计正式分。限定子集，非官方榜单。
- 评分先持久化预留及原答摘要，仅可核清的传输/格式错误允许一次追加复核；未决不重发。原评、首错及派生 grade 分开，按键继承有效判定。能力 FAIL、有效 UNRESOLVED、控制判错或语义分歧不重抽。
- 同一报告按候选/配置/臂/轨道/题型/能力/负载/滚动前、一次后、多次后列计划、实际、可观察、可判、PASS、FAIL、UNRESOLVED、NOT_TESTED、未适配、前提不足、合同、设施/供应商、暂停。逐键唯一终态，区分执行和评分缺口。绝对值报 PASS/可判、可判/计划、PASS/计划及分子分母，禁跨轨加权。相同题/分支/档位/重复/条件取双臂交集（迁移期另取三方及三组两两交集），各报样本、胜负平、百分点差与缺失。分列同题三次齐全、翻转和缺次，按场景或公共题聚类保留重复，固定种子重抽样报 95% 区间及小样本限制。无有效样本不排名，差异不显著不证等效。
- 按角色和稳定追加/no-op/内容更新/原文退出/重启列最终请求长度、prompt、cached/uncached、output/reasoning、调用、重复维护和可得延迟，标单位、有效数及未知。按 provider 口径去重，缓存仍占窗。仅同模型/配置/材料比，先核来源覆盖、布局和必要更新再判可避免的重复。禁填充、统一命中率门槛或延迟纠正。费用粗估或 UNKNOWN。多项同时改变不归因单组件。

## 7. 验证、恢复和交付

非部署干净检出，Node ≥22.19、Python 3、PG18，专属 `.local/benchmark/`，测试引用置 `.local/test-credentials/`，目录 0700、文件 0600。禁用敏捷实例、凭据、Scope、PG、服务及路径别名。现有命令如下，变量指私有核验路径。

```sh
git submodule update --init --recursive
npm ci
npm run check
V3_PRIVATE_PACK="$G" node --import tsx --test --test-concurrency=1 test_case/offline/benchmark/measurement-v3-g.test.ts
npm run verify
# R-B 新增私题脚本路径后运行，原 dev[0] 与 L 测试延期。
npm run benchmark -- measure-v3 preflight --config "$R_CONFIG"
```

W 先用拟新增 `npm run benchmark -- formal window --config "$W_CONFIG"` 和独立工作清单，不加载评分器。F 以 W、E1 实测分臂估算 216 臂次，含各窗 W 串行耗时。迁移期另用 dev 估算，smoke 原清单 2430 会话 × 9 = 21870 个计划历史导入轮，按逐题审计扣整题阻断的全部会话，再加预计 396 次提问和 324 私有臂次。分别按各系统导入/问答/分支的实测中位及高分位耗时、额外工具和维护、启动关停、评分吞吐及 429/Retry-After 等待估算串行时间范围和服务速率，缺证记 UNKNOWN。分批更新，无运行上限或放行门槛。

H6 补局部 correctness，覆盖全路由、错配/泄漏、容量缺面、自然压力反例、控制失败、篡改、断电、并发恢复、已写超时、身份漂移和断网离线复算。F 在同提交跑停续演练、双臂 E1、受控长链、实际角色与私题全部控制准入，分开脚本及真实模型，不启动 smoke。首错和未测保留。预检合格才独立冻结；以下为**拟新增**命令合同，现版本不可执行。

```sh
npm run benchmark -- formal preflight --config "$CHECK"
npm run benchmark -- formal prepare --config "$FORMAL"
npm run benchmark -- formal run --run "$RUN"
BENCHMARK_DISABLE_TARGET=1 npm run benchmark -- formal grade --run "$RUN"
npm run benchmark -- formal export --run "$RUN" --grade "$GRADE" --out "$BUNDLE"
BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1 npm run benchmark -- formal report --bundle "$BUNDLE" --sha256 "$SHA"
```

- 新入口另支持 `status|stop|resume --run`、`grade --run … --resume-grade …` 与显式 `--regrades`。持久化逐动作/请求预留、证据、封存和游标，独占锁；停止在安全边界。核归属、旧进程退出、域、效果、清单、代码与冻结一致，恢复仅派已证 UNSENT。中断/未知保留前缀、查账、隔离，不直接重发。可证未投的瞬态故障按冻结退避恢复；供应商限制及无进展以预检固定的每阶段活动信号、空闲时限及原因处置。正常推进不设累计调用、token、费用或整场时长上限。配置/合同变更新候选；失败与 INCOMPLETE 仍独立导出、复算。

D 按下列原十项分别标阶段证据和延期缺口，第 8 项三臂两轨及依赖项保留未完成。

- D 核全部成员与独立摘要，双禁派发逐字节重建。按授权将已停且归属明确的允许证据含源 run、首错、原评/复评、清单及恢复说明本地打包 tar.gz，核私有 NAS 挂载、回读哈希、隔离恢复复算后再按范围清理。保留活动、混合、未知、凭据及受限材料在原授权域。公开仅脱敏计数、相对引用及摘要。
- 对 #8 验收 1–10 顺序提交证据矩阵：①S 与历史链 ②完整系统和子集 ③共同窗预算 ④布局/闲置边界 ⑤Task/World ⑥观察关联 ⑦周期退出使用 ⑧三臂双轨实测评分 ⑨统一报告 ⑩旧批隔离、分流及 [#126](https://github.com/ExplodeCode6324/Secretary/issues/126) G0–G4 交接。逐项列证据、状态、首错、未测、风险。缺陷按题/轨迹和复现分派，产品归 Secretary，适配/题目/观察/评分归本仓，扩展研究交 #130。同步中英操作与索引，核差异、隐私、链接、必要 CI。此仓无 docs:check，Core 单独执行。独立复核后交 Master 终审；合并、部署、清理、关闭分别登记。

## 8. 独立复核

2026-12-14 本机 Claude Code 独立计划复核 R1，CHANGES_REQUIRED。读取 Core `d0934d8` 与本仓 `3877f3e` 两份完整双语计划及索引、Core AGENTS 与开发/复核工作流、issue125 计划/驱动/凭据与账务合同、#7 L、#189 X、#125 X3/V 决策段、v2 reader 和测试及 LongMemEval 文件清单。复核者只读，未独立确认 benchmark HEAD，执行者已核本地基线。

- B1、B2 采纳。§2/4 将 W 前移，要求 F 条件变化回验。原版优先，修订版按 Master 本轮追加决定处理。
- 建议 1–3 采纳。§4 说明凭据归属，§6 核双端点，§7 估时及限流。建议 4 核数一致，保留分母，更新索引。建议 5 统一每次实发前比对。建议 6 确认原模拟入口与测试范围，Core 负责新 profile。其余无异议项保留。

### R2 · 2026-12-14 · PASS_PENDING_CI

本机 Claude Code 独立通读 Core `d50dab7` 和 benchmark `93fd1b8d9f05a82d403eb85c6197a96cce7b74e2` 的中英计划，核两仓索引相关行与 Core 复核工作流。补充说明复读开发及复核工作流。复核者可核 Core HEAD，读取 benchmark 工作树外 HEAD 被拒，版本依据调度者核验。执行者提交记录前复核本地 SHA。R2 未重读 R1 的驱动、reader 或 X3/V。B1、B2 和六项建议均已处理。已审执行方案有变须回审。

**PLAN 已通过。** 采纳复核者更正，按 Master 的 #8 授权可开始本地实施。两仓候选 PR 必需 CI 仍须在合并前通过。保留全部计划验证，包括 R-B、最小实发适配、三臂 W、同窗 R-Core 实测、F 及变更复验、E 和评分逐发检查、正确性与记忆回归、Core 文档检查。实施后另作独立复核和 Master 终审。

执行意见均采纳。W 期间修复 Secretary 代码或驱动须另建 S，在本仓重新固定并重跑 W。§7 工期估算计入各窗 W 串行耗时。启用修订版时，报告须说明同一 100000 窗下三臂的可比条件和差异，保留原版分列。本节和索引同步登记本轮结论。

### R3 · 2026-12-14 · P3 PASS_PENDING_CI

本机 Claude Code 独立复核通过双臂计划，无计划阻断。复核者通读 Core `aaade3772b4d8d6a2b2114315405d1f3c0f59fb7` 与本仓 `261bb24d7e195c3f5841ae294d85cab9c42a6c4b` 的中英文计划、两仓索引对应行、Core 复核工作流和准备回执、本仓 [H1 回执](evidence/issue8-formal/H1.md)、package.json 脚本及 L 测试的环境开关。Core 版本与复核会话快照一致。本仓及 H1 Git 元数据未向复核者开放，由调度核对，登记时执行者复核提交。复核者未接触凭据、Hermes 私有配置或私题。原意见 SHA-256 `b29ead2f60f3854628a14d486a7187923a690c8b35b71390148b04d82d233711`。

确认 P3 优先级、延期与跨版隔离、原版优先、三窗预算、W 至 F 复验和 E1/E2 分母。按 Master 的授权可本地实施。W 中若修改 Secretary 或驱动，另建 S、重新固定并重跑 W。两仓候选 PR 必需 CI、准确 HEAD 的独立实施复核和 Master 终审仍待办。五项执行意见均采纳。

1. W 逐窗核双臂长链和 #125 本期核心场景所需容量，任一不够均不得选窗。区分本地估算阻断、已发请求的真实供应商拒绝和缺证，保留实际 count_method、可用量、请求与回执。64000 的 57899 > 48512、32768 的 36390 > 18432 均为本地模拟。进入 F 前，R-Core 须交齐九项逐项判断、证据和首错，必要链可运行。能力失败单列保留，不要求全题满分。生命周期或计量受阻、缺证导致无法归因均不放行。
2. 保留 SP、PS、SP。108 个配对中 Secretary 先行 72 次、ProkBot 先行 36 次。G 除总体配对外按先后位置、顺序和重复分层，披露顺序不平衡及其与重复的关联。
3. D 将 #8 第 2、3、8 项按证据标为部分完成或 DEFERRED。PR 只引用 #8，避免自动关闭。阶段交付后仍保留完整验收。
4. 每条结果和导出表带版本及运行编号，区分本期与同为 216/810 的历史 #122 H 复算。
5. 每次请求保留返回模型身份与版本。缺失、漂移或不匹配均不得判为同版可比。

**H1 集成。** `421626fefcda08d8f7563a78b0b0578e7e6588e8` 仅合入 `25f5f0c9bf60df18b2b0feced70b659d9adf999e` 与 `aa33529b7b0b0ca62937400e624de4573b54d205`。核对四个新增文件与 H1 一致。Node 22.22.0，`npm ci --offline --ignore-scripts --no-audit --no-fund` 后，按 H1 命令双禁派发，在该检出独立临时 G 副本上重跑 H1、v3 G，11/11 通过，零跳过。已移除临时副本。未执行真实派发、评分或候选 CI。
