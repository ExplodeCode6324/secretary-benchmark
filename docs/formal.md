# #8 双臂私题运行手册

[English](formal.en.md) · [P9 / D9 证据](fix/fix_20261215_issue8_feedback.md) · [P8 历史](fix/fix_20261215_issue8_formal.md) · [P6 验收](fix/evidence/issue8-formal/P6-isolated.md) · [P7 计划](fix/fix_20261214_issue8_formal.md) · [P5 固定版本](fix/evidence/issue8-formal/P5-B1.md) · [P5 回环](fix/evidence/issue8-formal/P5-B2.md) · [P4 回执](fix/evidence/issue8-formal/P4.md) · [W 配置模板](../examples/formal/window.json)

## W4 选窗

**D9 新冻结。** W01–08 已永久封停，按各自原冻结读者双禁复算。D9-B 已固定执行锁，Core 200000 模拟 cold 已通过。真实 W 须先完成候选头原生验收，并为本次执行取得授权。阶段结果见 [P9 / D9 证据](fix/fix_20261215_issue8_feedback.md)。

由获授权的实发执行者在干净、非部署的候选检出中执行。调度者在各检出之间独占安排 PG18、专用无挂载 Lima 和服务访问。保留规范 origin、两个 SUT 及递归 Pi，核对 S 执行锁 `2c2cd4426512918b0ab364f63b34e61cc62a61a5`、候选清单与同头模拟 cold 封存。正式操作前按此锁双禁复读容量。使用 Node 22.19+、Python 3、Git 和 `npm ci --ignore-scripts`。需要本机许可的 [ProkBot](prokbot-runtime.md) 的原版及修订版运行库。禁止借用部署实例、其服务与凭据，禁止从路径别名启动。

在本检出的 `.local/benchmark/` 下新建 0700 目录，将模板复制为 0600 普通文件。把 `batch` 换成从未使用过的 1–38 位小写字母、数字和连字符，首位不能为连字符。把 `coreRoot` 换成拥有当前候选档封存的干净 S 检出的规范绝对路径。使用模板中的 `window=200000`、`windowPolicy=issue8-fixed-200000-v2`、`expansion=null` 和 `candidates=[200000]`。保留时点和截止，实际等待最多 180 步、180 秒。出站无进展 120 秒停止，明确未连接时退避 1 秒。两臂配置、材料和处理机会由程序生成并冻结。运行中保持代码、安装、配置和身份引用不变。

新冻结的 Go 公告由 1017 更新为 1214。请求模型和预期返回标识仍为 `deepseek-v4.1-flash`，实际返回版本独立记录。实发路由 `go` 仅取配置中的两个文件名，指向本检出 Git 忽略的 `.local/test-credentials/`，权限 0700/0600。`billing` 沿用原文件名，核验既有工作区、账户、来源、时点、同一 Hermes Go 身份、端点及模型。身份摘要绑定工作密钥摘要，评分另用同账户不同密钥。工作和评分均不查余额或额度，无需资金确认或刷新账单。额度或余额错误实际阻断时立即暂停相关派发，保留原件并通知 Master。不读取 Hermes 私有配置。使用清洁终端，不导出模型密钥或 PG、Secretary、Git 覆盖项。回环验证时删除整个 `credential`，把 `route` 改成含 `kind=fixture` 和本机专属 `endpoint=http://127.0.0.1:PORT/v1/chat/completions` 的对象。回环服务必须由测试者控制。夹具不会生成选窗收据。

**新测默认。** ProkBot 从原版 200000/136000 开始，摘要阈值为 `floor(68 × W / 100)`。按 [P4-ProkBot](fix/evidence/issue8-formal/P4-ProkBot.md) 分别核许可、镜像及运行文件摘要、回读、重启与原始 wire。两臂共用 `off-v1`。Secretary 五个工作角色关闭思考，ProkBot 主、摘要、提取等使用原生 `none/disabled`。唯一例外 `native-auto-review-low-v1` 限可绑定分类工具和提案的原生自动审批，按 `low/enabled` 逐次单列，含请求、响应、上限及可得用量。禁止由代理改写。独立 H5 保持 ultra → max。

首笔实发前，在干净集成检出运行 `BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1 npm run benchmark -- formal variants`。独立保管四项摘要。在私有 W 配置增加 `choiceDigest`，取回执原值 `digest`。实发入口重读两套本机构建，缺少摘要或摘要不符均拒绝。仅本机回环允许省略该字段，stock 和 resume 仍核对两套构建。以下命令获授权后才能执行。

```sh
umask 077
unset BENCHMARK_DISABLE_TARGET
export BENCHMARK_DISABLE_JUDGE=1
npm run benchmark -- formal stock --config "$W_CONFIG"
npm run benchmark -- formal status --run "$BATCH"
# 核对 STOCK_CHECKED 与原版准入证据后继续
npm run benchmark -- formal resume --run "$BATCH"
BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1 \
  npm run benchmark -- formal window-report --run "$BATCH" --sha256 "$REPORT_DIGEST"
```

- 先运行 `stock`，核对 `STOCK_CHECKED` 和冻结的原版准入，再由 `resume` 以同一种子和同一组机会开始新域双臂。核对 `variants.digest`、配置 `choiceDigest` 和 `status.switchDigest` 一致。原版通过则沿用。仅同窗首个拒绝为 `FORMAL_CAP_UNKNOWN`、零预留、零发送且原请求和停域证据齐全时，采用已冻的 `native-budget-v1`，工作上限 4096、审批 16000。异常即停，保留原件。双禁报告在两臂完成时使用独立保存的 decision 摘要，失败臂使用其已对账 H2 封存摘要。
- W4 两段仍各核 12/12 来源和维护证据。两臂各须证明两个既定来源中至少一个最迟在重启前首个 `exit` Main 自然退出，同一来源在重启后首个 `restart` Main 仍退出，期间无原文重驻。两个重启后步骤均须有 Main，至少一个有绑定的新输入及持久非空答复。每臂独立取证。
- `status` 在另一终端查看游标、首错、进程所有者、未决动作、请求状态和摘要。只在活动臂使用 `stop`，等动作结束、域已停、状态 PAUSED 才 `resume`。续跑前核原件和宿主效果。断电、未决预留或未证实停域时保留全部目录，双禁下用 H2 的 `formalPrefix` 对账，禁止直接重发。完整或失败的域均不重开。
- 在 `.local/benchmark/formal-host-v1/<batch>/` 保存本批专用种子、承诺、原版排除和逐臂封存摘要，H2 原件在同级 `formal-v1/`。另存输出的 `decision`，用双禁 `window-report` 重算。两臂均须完成 34 步、29 投递、来源覆盖、一次自然退出、真实工具、角色、窗口、重启及独立续作。缺面记录在 `decision.json`。无返回版本记 UNKNOWN。只有真实 SELECTED 才将 0600 的 `selection.json` 与独立 `selectionHash` 交给 Core，摘要是解析后按原键序序列化的 SHA-256。须经调度验收才开 R-Core。保留首错、所有前缀及停域后留存的卷。ProkBot 成功停止时先导出再释放本域临时卷，异常域留卷待核。原件和许可材料不得提交。

Master 已确认 Secretary 批跑沿用 `pump:false`，按实钟等待原定退避到期后由驱动调用 settle。日常服务定时器的独立对照见 [S 回执](fix/evidence/issue8-formal/P4-Secretary.md)。新 W 在整合验收及另获授权后冻结新域、新种子和新台账，禁止复用夹具决定或历史批号。每个受阻动作及其唯一合格作业只允许一次原生到期机会，5 秒只约束启动。再次失败、停滞、待人工裁决或发送与效果不明即停相关链，保留首帧与错误。待人工裁决单列。需要特殊干预时先留证并交 Master 决定。

### 原生操作与重试证据

新域在派发前冻结与 D9 政策、W4 及 200000 绑定的当前 `nativeEvidence`，含 `capture-budget-v1` 及 `private-window-diagnostic-v2`。原生首次创建判据见 [P8 历史回执](fix/evidence/issue8-formal/P8-B8b.md)。每次启动、重启和停域都绑定同域清单、水位、原生事务与对象。停妥后复核文件与日志无漂移。私有 H2 含原始对象、命令和工作区字节。原件及导出副本仅放在受控目录。用独立保存的摘要双禁复算，不需重启 Core、访问数据库或重新执行工具。

- 先核 `retryEvidence`。原生状态与快照均能证明在途、未决或未确认停止，且首错与停域证据一致时，`INELIGIBLE` 表示资格前拒绝。此时没有等待或启动时间。`MISSING` 表示缺少应有记录，`CONFLICT` 表示证据矛盾。三者均阻断。已有真实重试仍核对唯一原生启动及 +5000 ms 界限。
- 对照 `nativeStops` 和 `operationChecks` 逐次核停域、逐笔核操作与授权。shell 未启动和进程组已停分别取证。仅有 STOPPED 或错误文本不证明未执行。只有源码锁定版本的未启动回执与独立停机证据同时成立，才可通过该项。
- `nativeEvidence` 和 `nativeWrites` 分别报告原生证据与持久首写次数。新域仅允许内建工作区的首次创建通过该项。须核默认模式、内建授权规则、ABSENT 前态、唯一派发、原生成功回执，以及请求、对象和停域文件的字节一致性。同一操作 ID 的成功读回不增加写入数，模拟账本的 `effects.writes` 单列。覆盖、越界、人工替代或缺证均阻断。
- `isolation.safe=true` 且阻断项为空才证明隔离成立。完全证实未发的 Secretary 内部反馈 Main 拒发，只有在新冻结的严格 W 且政策及原生证据匹配时，才可能允许登记一个从未派发的独立诊断 P 槽。失败域不可恢复、重试或选窗。

### P6 宿主重验及隔离验收

原生到期且原退避回执持久化后，专用线程只读本检出的安装依赖，沿用完整清单与根 `.bin` 排除。宿主同时核 S 其余设置及 P 运行库和镜像。固定入口、空环境和白名单参数限制线程，Node 线程本身无安全隔离保证。宿主核唯一回传、顺序、摘要及正常退出，复核双层租约、输入、日志头、游标、捕捉、效果与活动，再用同一入口重编日程并核来源、身份与冻结。失败即停，不回退。每次实际发送仍独立、同步重验。保留 `pump:false`、原 300 秒退避、到期起算的 5000 ms 启动门限、原总截止和独立流监督。

在专用环境中设置 `H6_CORE_ROOT` 为上述干净 Core 检出。按当前候选逐项验收，单独串行运行，任一意外失败立即封停。所有夹具均禁裁判、无凭据，保留私有原件。每次只指定一种模式。

```sh
umask 077
export BENCHMARK_DISABLE_JUDGE=1 H6_CORE_ROOT
npm run check
BENCHMARK_H6_RECHECK=1 node --import tsx --test test_case/offline/benchmark/measurement-formal-h6-recheck.test.ts
BENCHMARK_H6_REHEARSAL="$MODE" node --import tsx --test test_case/offline/benchmark/measurement-formal-h6-rehearsal.test.ts
```

- `BENCHMARK_H6_RECHECK` 在同候选、相同 58 份脚本回执和原生安装下交替测五对完整宿主重验。串行走同步 current，并行走恢复 current。逐项比对清单、spec 和冻结，记录各阶段及未分解毫秒。结果只覆盖退避落盘至可下令边界，无产品调用、真实等待或身份实测。脚本域仅供计时，不可续跑。
- `MODE=late` 仅夹具在退避回执写入后实等，须仅迟启拒绝、无新增发送。`MODE=recovery` 用两次独立进程和新域，核普通摘要故障、原排期恢复、唯一后继及停域。`MODE=window` 另做双臂全链。以计划中的分母和实际覆盖逐项验收。
- 私有 `secretary.native-timing` 在重试命令结束或拒绝后落盘。实钟字段 `due/commandAt/workerAt/settleAt/nativeAt` 分别是原到期、下令、worker 取时、settle 入口和阻断后同作业唯一 `consciousness.started.occurred_at`。另核日志，缺测为 null 或缺项。`spans` 为退避返回后相对单调毫秒区间，有嵌套。`deliveryMs` 含父线程忙等候回调，`exitMs` 到收到正常退出。`costMs`、`workerCostMs` 是计时记录与 worker 观测的局部耗时，不含事后写盘，不从总耗时扣除。列出下令和原生启动余量。所有正例实测原生启动距原门限最小须 ≥250 ms，此项仅作隔离验收，不改运行门限。

## W 向 R-Core、F 的交接

W 已结束且双禁复算为 SELECTED 后，调度者核实工作 S、原始 benchmark 提交、两臂选窗证据和 R-B 回执，交出原始选窗文件及摘要。R-Core 用同一 S 实测，逐项交九份私有 JSON 和一份[总表模板](../examples/formal/core-matrix.json)。另见[单项模板](../examples/formal/item-1.json)。模板故意保留缺测和未验收状态。以下合同中小写十六进制长度指字符数，文件字节摘要包括结尾换行。

| JSON 对象 | 必需字段和约束 |
| --- | --- |
| 共用身份 | 总表及九份单项均有 `version` 值 `issue8-private-pair-v2`、`core` 值 S 完整提交、`benchmark` 值 W 实发的完整 40 位提交、`selectionHash` 值选窗收据的 64 位摘要、`windowPolicy` 值 `issue8-fixed-200000-v2` 和 `window` 值 200000。 |
| 总表 | 除共用身份外仅有布尔 `accepted`、`cold`、`matrix`。仅调度者在查验九份文件、首错及各自必要链后确认 `accepted=true`。 `cold` 仅含真实 cold 的 `label`、独立保管的 `closed` 摘要。宿主离线复验同一 W、所选共同窗、配置、重启与实际边界。 |
| matrix | 恰好九行，`item` 按 1 至 9 的整数排序。每行另有 `status`、`file` 和 `proof`。file 为同一 0700 目录内各自不同的 0600 JSON 基名，proof 为其原字节 SHA-256。禁用链接。 |
| 单项 | 共用身份、与总表一致的 `item` 和 `status`、非空字符串 `coverage`、字符串数组 `notTested` 和 `blocking`。可增加可追溯的封存编号、首错与能力结果。coverage 须说明实际覆盖面和可复核的证据位置。 |
| 状态 | PASS 要求两数组均空。PASS_WITH_GAPS 限额外覆盖缺口，notTested 逐条写明未测，blocking 必须为空。必要链未测、生命周期或计量受阻、证据不足以归因时用 NOT_TESTED 或 BLOCKED，写明原因，保持 accepted=false。能力题答错保留原判，单项判断针对设施和可归因性。 |

将验收文件私有复制至本检出的 `.local/benchmark/` 下。将总表规范绝对路径和原字节 SHA-256 写入两份配置的 `prior.rCore`。 `prior.window` 写 W 的 batch、decision、selectionHash。清单和封存原件保留在 W 检出。后续提交重验原 W 身份、祖先关系、依赖、执行文件差异和全部封存。保留新旧提交及差异。改动实际执行路径须另冻并复验。历史重读仅限双禁，不得据旧游标启动。

## F 预检与 E 工作

使用[预检模板](../examples/formal/preflight.json)及[正式模板](../examples/formal/formal.json)。配置、材料、身份引用和导出均私有。将 H1 完整 G 的 74 个文件独立复制到 `.local/benchmark/issue8-materials/G` 并核实 [H1](fix/evidence/issue8-formal/H1.md)。核对 H2 现有已验证引用。工作与裁判用同一账户的不同测试密钥。遇到真实服务拒绝保留现场并报告调度者。宿主不查询余额。

- 指定干净的 Hermes `97a9ae8ee55d31bebce49f1fb6b5ef775323976a` 检出与绝对 Python 解释器路径。双禁 `reader-check` 用空 HOME 和内置回复观察实际请求，输出 READER_ONLY。macOS 读者子进程另禁网络。将完整 defaults 原样写回两份配置。示例使用本次离线实测的 ultra → max 映射。实测仍由独立 H5 检查。配置准备后不可修改。
- 预检和正式使用不同的新编号，相同的时间、凭据引用、reader、W 与 R-Core 交接。每次运行或恢复复验条件，每次发送用当前来源重编。PG18 与两版专用运行库须可核验。滚动压力、工具效果、角色和恢复另核验同候选受控长链。仅在调度验收 W、R-Core、R-B 和安排独占后开始。
- 预检为 12 臂次、56 观察。首个工作臂完成至少一个动作且尚有剩余动作时，在另一终端执行一次 stop，等 PAUSED 后 resume 原批。用 status 核查。只在全部工作封存后启动控制。H5 独立运行 36 控制，42 项全过、实际路由、预算、机会和停续通过才出 ready。控制仅格式错误时允许显式追加一次 control-review。其余失败保留首错另行处理。
- 复制预检编号和 ready 至正式配置的 preflight.batch 和 preflight.digest。prepare 独立重放控制与资格后冻结工作清单。run 按 SP、PS、SP 串行执行 216 臂次，每次新域。798 个分支内键都须有封存终态，再由 H5 加 12 个跨项。预检和正式不得共用控制或成绩。windowTimes 列 W 原版核查和双臂实测耗时。分臂时长和动作统计采用第 50、90 百分位。按每臂 108 次外推，含 H2 启动到停域及已观测暂停，缺测用 null。它们是更新排期的估计，不是运行上限。

```sh
umask 077
BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1 npm run benchmark -- formal reader-check --config "$CHECK"
BENCHMARK_DISABLE_JUDGE=1 npm run benchmark -- formal preflight --config "$CHECK"
npm run benchmark -- formal status --run "$CHECK_BATCH"
npm run benchmark -- formal stop --run "$CHECK_BATCH"
BENCHMARK_DISABLE_JUDGE=1 npm run benchmark -- formal resume --run "$CHECK_BATCH"
BENCHMARK_DISABLE_TARGET=1 npm run benchmark -- formal grade --run "$CHECK_BATCH" --phase controls
BENCHMARK_DISABLE_JUDGE=1 npm run benchmark -- formal prepare --config "$FORMAL"
BENCHMARK_DISABLE_JUDGE=1 npm run benchmark -- formal run --run "$RUN"
```

## G 独立评分与 D 阶段重建

以上及下列命令假定两个开关原先均未设置，按行选择通道。只有工作封存且目标已停后才能核准本批裁判。先跑 controls。仅在 H5 可复核的格式错误上追加 `--phase control-review`，适用于预检或正式。通过后执行普通 grade。暂停时保留相同 phase 或 regrades 参数，追加 `--resume-grade "$JUDGE_ID"`。status 列出各裁判编号，stop 仅在活动边界生效。原评后，按需显式 `--regrades eligible`，仅对格式异常、可证未连接或已拒绝 429 追加一次，保留原评。禁止语义择优、未知请求重放及跨批补录。执行细节与偏差见 [H5](fix/evidence/issue8-formal/H5.md)。

```sh
BENCHMARK_DISABLE_TARGET=1 npm run benchmark -- formal grade --run "$RUN" --phase controls
BENCHMARK_DISABLE_TARGET=1 npm run benchmark -- formal grade --run "$RUN"
BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1 npm run benchmark -- formal export --run "$RUN" --grade "$GRADE" --out "$BUNDLE"
BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1 npm run benchmark -- formal report --bundle "$BUNDLE" --sha256 "$SHA"
```

- BUNDLE 在 `.local/benchmark/exports/` 下使用全新目录名。GRADE 为最后的实际原评或复评编号，可省略，未完成导出时省略。另存输出 sha256，指向 bundle.json 原始字节。包包含私有 G、条件、计划、已封存的连续工作前缀、裁判封存和原评/复评表。双禁 report 不依赖凭据、产品或服务。重编计划、核验原字节和 H2 封存，再逐表重算。未封存的当前域必须另保留原目录、首错和对账摘要。
- INCOMPLETE 保留实际分母和首错。REBUILT 表示已复算，仍按行区分执行缺失、评分缺失和能力失败。逐臂列计划、已执行、可判及通过数，分列同批可比交集和已证同版交集。交集为空不排名。缺版本 UNKNOWN。注意 SP 先行 72 次、PS 先行 36 次，顺序与重复相关。披露同模型、开发可见控制与题面线索的限制。pi-hermes 和 LongMemEval 均为 DEFERRED。本次只交阶段结论。只发布脱敏汇总。

严格与诊断评分均重核原截止和控制见证。到期后不得新增评分调用。准备评分后若 H2 目录存在但宿主冻结丢失，保全原件并停在 `FORMAL_DANGLING_SLOT`，禁止重建冻结或重发。完整响应审计或解析失败计 `meters.invalid`，部分或无响应计 `meters.unresolved`。两者均阻断，均不计入已核调用。

## 诊断续跑

**不可撤销的后继。** 严格 W 已 SELECTED 时，只有确认存在下游缺口才走此路。在交接文件 `parent` 内额外指定 `rCore`，包含[缺口表](../examples/formal/diagnostic-r-core-gap.json)的绝对路径 `file` 与原始文件 `sha256`。表中绑定 W 批号、原 selectionHash、同一 `windowPolicy` 和 `window`。九项按原序填写，未执行或受阻项分别写 NOT_TESTED 或 BLOCKED、proof 为 null。实测项 PASS、PASS_WITH_GAPS 或可隔离能力失败 FAIL 逐项用 `proof` 指向原单项 JSON 的 file、sha256。须与同版 S 和 W 一致、覆盖说明非空且 blocking 为空。liveCold 通过时 cold 填 status 为 PASS、原 label 和 closed，重验原封存。缺有效实测写 NOT_TESTED 或 BLOCKED。不得把有未决效果或停止存疑的实测写成未测。无缺口不得转移。未选窗时禁止传 rCore。占用后继后原路禁止再启动。

仅诊断 E1 在首个可用臂完成两个动作后自动请求停止。严格 E1 沿用操作者手动停续。转移后子控制器 status 原位计入父批已封前缀，stop 仅停止子控制器活动槽或本批活动裁判。已暂停的裁判保留原阶段并追加 `--resume-grade "$JUDGE_ID"`。已完成或已失败的裁判只可按同一冻结编号完成封存和报告。冻结缺失、效果未对账或派发不明时禁止恢复。

严格失败先保存原 status 与双禁报告。失败臂用 H2 封存摘要复算；两臂都完成时用 decision 摘要。正式 W 后 R-Core 存在缺口时，引用原决定和两份完成封存。诊断保留原始缺口，不签发选窗、九项验收、live cold 或 ready。工作与裁判共享唯一后继约束，保留宿主台账、next- 与 slot- 文件和所有 H2 目录。冲突、缺封、响应不明、外效未决、身份漂移、过期或停域不明即停。仅可证明已交付且内部影响被隔离的动作保留 UNKNOWN。禁止修补失败域或将缺答记通过。

私有复制[W 交接](../examples/formal/diagnostic-window.json)、[E1](../examples/formal/diagnostic-preflight.json)、[E2](../examples/formal/diagnostic-formal.json) 模板。DW、DE1、DE2 为配置路径，D、D1、D2 为互异的新编号。填入严格 status 的 header、原版封存、SP 顺序的一或两份工作臂封存与独立 verdict 摘要。P 缺席须证零交付、无预留和无原域，后继仅按原材料在独立新域执行该槽一次。两臂都试过时新增 W 为零。继承路由、工作凭据、cold、时间和版本。E1 使用独立保存的 D 摘要，E2 使用诊断 E1 控制回执。保留独立裁判引用和准确 reader 默认值。仅本机回环 W 可接 judge 为 null 的回环 E1，合成 reader 省略 reader-check。

```sh
umask 077
unset BENCHMARK_DISABLE_TARGET BENCHMARK_DISABLE_JUDGE
BENCHMARK_DISABLE_JUDGE=1 npm run benchmark -- formal diagnostic window --config "$DW"
npm run benchmark -- formal diagnostic status --run "$D"
BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1 npm run benchmark -- formal diagnostic window-report --run "$D" --sha256 "$D_DIGEST"
BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1 npm run benchmark -- formal diagnostic reader-check --config "$DE1"
BENCHMARK_DISABLE_JUDGE=1 npm run benchmark -- formal diagnostic preflight --config "$DE1"
npm run benchmark -- formal diagnostic status --run "$D1"
BENCHMARK_DISABLE_JUDGE=1 npm run benchmark -- formal diagnostic resume --run "$D1"
BENCHMARK_DISABLE_TARGET=1 npm run benchmark -- formal diagnostic grade --run "$D1" --phase controls
BENCHMARK_DISABLE_JUDGE=1 npm run benchmark -- formal diagnostic prepare --config "$DE2"
BENCHMARK_DISABLE_JUDGE=1 npm run benchmark -- formal diagnostic run --run "$D2"
BENCHMARK_DISABLE_TARGET=1 npm run benchmark -- formal diagnostic grade --run "$D2" --phase controls
BENCHMARK_DISABLE_TARGET=1 npm run benchmark -- formal diagnostic grade --run "$D2"
BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1 npm run benchmark -- formal diagnostic export --run "$D2" --out "$BUNDLE"
BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1 npm run benchmark -- formal diagnostic report --bundle "$BUNDLE" --sha256 "$SHA"
```

逐条核回执再推进。PAUSED 后禁裁判执行 `formal diagnostic resume --run "$D"` 或对应的 E 编号。活动域可另终端 `formal diagnostic stop --run "$D1"`。E1 自动停续必须实停、对账和恢复，受干预对耗时单列。两批 H5 各自验证 36 控制、42 项。`--phase control-review`、`--resume-grade` 和 `--regrades eligible` 仍按 G 的限制。不得以正式 ready 替代诊断回执。

严格 E1/E2 已启动且有可隔离失败时，用 `BENCHMARK_DISABLE_JUDGE=1 npm run benchmark -- formal diagnostic transfer --config "$TRANSFER"` 代替对应阶段的诊断启动。[接管模板](../examples/formal/diagnostic-transfer.json) 填入新控制器编号和严格 status 的批号、schedule 摘要与完整有序 prefix 封存。沿用原日程和键，已封存槽位保留原址，只能继续未发的独立槽位。PAUSED_FOR_REVIEW 时保留连续失败组并报 Master，复核后使用该组准确摘要随 resume 加 `--ack "$SHA256"`。确认不能解锁不安全的域。阻断时只能双禁 export/report 已封存前缀。DIAGNOSTIC_ONLY 保留失败项，无正式资格。

## W01–08 历史复算

- 使用每批原冻结检出和原裁决读者，双禁下以独立保留的摘要复算。D9 入口拒读旧域，也拒绝其后继。[原冻结检出及回放索引](fix/fix_20261215_issue8_feedback.md#历史读者)。W08 的原结果为 INCOMPLETE、隔离不安全、不可恢复，无选窗和后继。未封存前缀用对应版本 H2 只读核验。
- 宿主按真实请求、预留、响应进度和适配器已核实的活动重置空闲计时。普通维护机会、启动与关停独立核算。S 产品每次模型调用仍有原生 120 秒超时，真实上游缓慢时可能早于空闲门限停止。出现未知预留时保留原件，禁止重发。

## Secretary 闭合后的来源补证

如切面诊断只列出部分来源，在保留原域的非部署检出中，使用独立记录的 H2 run 和 seal 复算。保持 `.local/benchmark/formal-v1/<run>/`、`.local/benchmark/secretary-formal/<domain>/home/core/journal.jsonl` 与同级 `objects/`。域号取封存 spec 的 `bindings.domain`。复算不需要 PG 数据库、配置、密钥或运行中的服务。另检出复算时，只复制上述闭合证据至同名空位置，保持目录 0700、文件 0600，按相对路径逐文件校验长度和 SHA-256，留存清单。副本仅供只读复核，不可启动。

```sh
umask 077
BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1 \
  H3S_SOURCE_SEALS='[["<run>","<seal>"]]' \
  node --import tsx --test test_case/offline/benchmark/measurement-formal-secretary-sources.test.ts
```

仅适用于有来源切面的纯文本、无撤回、单宿主周期、正常停域的 COMPLETE 工作臂。可含计划内 Core 重启，不支持暂停后重新接管。双禁读者按 H2 切面水位核日志链，按事件所在事务核早于完成证明，逐条核投递、处理、维护清单和提取键。逐切面保留原判、补证摘要及独立提取键数。处理范围不能证明语义采用，补证不改变原判或选窗门禁。缺少原件、格式不符、校验失败或超出适用范围时保留缺口，不回填证据。
