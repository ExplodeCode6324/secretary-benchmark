# 原生测量

[#8 双臂私题与 W4 正式运行手册](formal.md)

[English](measurement.en.md) · [仓库首页](../README.zh-CN.md) · [计划与证据](fix/README.md)

## Measurement v3

v3 对原生 Secretary、pi + pi-hermes-memory 和 ProkBot 做有限窗口及生命周期预检。各系统在各自独立的数据域运行，由脚本提供应答。单臂通过说明所选适配、实际请求观测和重算在冻结条件下可用。私有题与 LongMemEval 的正式评分批次由 [benchmark #8](https://github.com/ExplodeCode6324/secretary-benchmark/issues/8) 承接。

参照 [#125 原版校准](fix/evidence/issue125-calibration/verification.md) 和[分批配置](fix/evidence/issue125-calibration/receipts.json)。提取某批的 `config` 到私有目录。仅 Secretary 的 dev 可选 `restartRead: true`，在原问题、维护和观察之后重启同域并单列一次不评分的 Log 检索与切片回读。脚本已知首条会话标识。遇 INTERRUPTED 保存原始前缀，先对账，禁止直接续派。

### 准备检出

使用 Node.js 22.19+、npm、Git、Python 3，将 PostgreSQL 18 服务端工具加入 PATH。使用干净的非部署检出，检查两套 Secretary gitlink 及递归子模块。输入、运行设施和导出放在有明确归属的 `.local/benchmark/` 目录，私有文件仅属主可读写。源码指纹包含 HEAD。恢复需使用原预检提交、相符运行时及原数据域。

```sh
git submodule update --init --recursive
npm ci
npm run check
```

Secretary 启动独立的 PG18 实例。另两臂预先安装[固定版 pi](pi-runtime.md#prerequisites-installation-and-clean-verification)以及[授权的 ProkBot 与专用 Lima 虚拟机](prokbot-runtime.md#configuration-checkout-independent-reuse-and-cli)。`measurement/v3/native/profile.ts` 使用本机固定版布局 `~/.local/share/secretary-benchmark/issue122-native/`，其中 `pi/` 是运行时前缀，`prokbot/runtime.json` 是私有虚拟机描述。描述指定 Lima 传输、虚拟机名、Lima 目录、二进制位置和可选缓存位置。授权及运行材料保留在本机。固定版[私有题包](fix/evidence/issue7-measurement/G.md)清单和 [LongMemEval](fix/evidence/issue7-measurement/L.md) 语料及答案放在配置引用的私有目录。

### Secretary 角色预算

现役 measurement v3 只接受 `request-local-tokenizer-v3`。五个角色逐个设置 `generation.requestOutputTokens` 和 `generation.reasoning`（`low` 或 `off`）。仅摘要和对齐必须再设置 `generation.retryRequestOutputTokens`。角色上限为 `outputTokens`。每档须在角色和模型额度内，重试至少等于首档且不得超过扣除安全预留后的半窗。worker 逐项匹配常规 32 个变量。#8 配对另锁安全比例、记忆更新、对齐和 World 设置，共 39 个。推理计入总生成，未知值保持空缺。

`secretaryProfile(100000)` 为脚本预检设置 100000 输入上限、4096 工具预留、5000 安全余量。Main 8192、Task 4096、摘要 8192 → 16384、提取 4096、对齐 4096 → 8192。该入口的其他脚本窗逐角色显式设置普通请求 4096、摘要和对齐各 2048 → 4096，输入上限为窗口减 4096，工具和安全分别为 512、1024。各角色上限取本角色最大档，对齐 off，其余 low。上述数据仅用于脚本，正式 #8 须另行冻结。

**受测版本。** measurement v3 与隔离 worker 固定 [Core S 和 #8 配对校准](fix/evidence/issue8-formal/P7-integration.md) 的 `6bdadd114f67d3af1aee37414e048da6bf2cb7a1`。本地递归核验使用规范远端和本地对象。发布依赖前仍须从规范远端全新递归检出。历史 [K2](fix/evidence/issue189-reader.md) 和其他封存用各自原提交、原配置和原域复算。

### ProkBot 新测默认与经验

从 [ProkBot 新测模板](../examples/measurement-v3/prokbot-default.json) 创建私有配置。使用 `measure-v3 preflight`、`scenario=pair` 和 `issue8-private-window-v4`。新模板仅省略 ProkBot 窗口，解析后冻结原版 128000，摘要阈值为 87040。与 Secretary 配对时两臂使用相同私有种子、语义时间、截止、180 步和 180000 ms。Secretary 样本显式指定相同窗口，五角色按实际工具和生成预留计算余量，逐请求核 `count_source` 和 `count_method`。无需 dev[0]、LongMemEval 或裁判。W1 至 W3 只读。其他场景、显式配置和旧冻结保留其原有含义。

原生审批从全局能力列表取值。只声明 none 会使审批缺字段，不能证明已关闭。按 [P4 实验记录](fix/evidence/issue8-formal/P4-ProkBot.md)，工作路由要求 `reasoning_effort=none` 与 `thinking.type=disabled` 同时出现。唯一例外是与分类工具及提案绑定的原生审批，要求 `low/enabled`，单列次数、用量及上限。两版均核许可、固定镜像与清单、设置回读、重启和实际请求。先验证原版，缺 cap 时在出站前拒绝并封存，再用相同种子另冻 `prokbotVariant=native-budget-v1`，工作 4096、审批 16000。禁止混用、代理改写和自动重派。脚本结论仅限校准，共同窗口须按 [正式运行手册](formal.md) 复验。

本例只生成并运行受控本地回环，须在分配的专用 Lima 时段执行。种子写入私有文件且不回显。

```sh
umask 077
mkdir -p .local/benchmark
P_CONFIG="$(mktemp .local/benchmark/prokbot-p4.XXXXXXXX)"
node --input-type=module - "$P_CONFIG" <<'JS'
import { readFileSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
const config = JSON.parse(readFileSync('examples/measurement-v3/prokbot-default.json', 'utf8'))
config.pairSeed = randomBytes(32).toString('hex')
writeFileSync(process.argv[2], JSON.stringify(config))
JS
npm run benchmark -- measure-v3 preflight --config "$P_CONFIG"
```

默认 Secretary 脚本没有提示缓存，在模拟用量中显式给出零命中。自定义用量保持原值，缺失仍为未知。

### 运行与重算

从[三臂预检配置](../examples/measurement-v3/preflight.json)起步。`privateRoot` 和 `longMemRoot` 必须引用本地已核验的题包和固定 LongMemEval 输入。[Secretary #125](https://github.com/ExplodeCode6324/Secretary/issues/125) 使用同一入口的 [Secretary 单臂生命周期校准配置](../examples/measurement-v3/calibration.json)。将需要调整的示例复制到本检出忽略目录，在那里修改窗口、处理机会、运行时和轨迹，再从干净的检出启动。分别报告各臂各窗口的可行性，再核对生命周期是否达到所需压力。

```sh
npm run benchmark -- measure-v3 preflight --config examples/measurement-v3/preflight.json
npm run benchmark -- measure-v3 preflight --config examples/measurement-v3/calibration.json

BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1 \
  npm run benchmark -- measure-v3 history --config "$HISTORY"
```

将 `HISTORY` 设为本检出内仅属主可访问的 `history-v3` 清单。清单引用原始已核验 E2 归档与清单、first/main/backfill 根及 D2 回执。历史入口只读核验归档，全程禁用目标与裁判。详细输出保留私有。[历史复算证据](fix/evidence/issue7-measurement/H.md)

使用启动时输出的运行 UUID 查询 `status`，或在第二个终端发出协作式停止请求。`STOPPED` 确认已到样本边界。每个样本独立保存派发记录和封存。恢复要求冻结条件一致且剩余工作可证尚未派发。不确定回合保留未决。转移导出前，确认控制器、所属进程和工具桥已停止。

```sh
npm run benchmark -- measure-v3 status --run "$RUN"
npm run benchmark -- measure-v3 stop --run "$RUN"
npm run benchmark -- measure-v3 resume --run "$RUN"
npm run benchmark -- measure-v3 export --run "$RUN" --out "$BUNDLE"
BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1 \
  npm run benchmark -- measure-v3 report --bundle "$BUNDLE" --sha256 "$BUNDLE_SHA256"
```

将 `RUN` 设为运行 UUID，`BUNDLE` 设为 `.local/benchmark/` 下新的私有导出目的地，`BUNDLE_SHA256` 用预检或导出回执中独立保留的 `sha256`。报告核验封存成员、重算报告字节，并在指定摘要时核验封存清单。离线端即使没有原生运行时，也可在禁用目标与裁判时重算。

`status --run` 的 `COMPLETE` 表示执行已结束并封存。预检、导出及离线报告在结果为 `INCOMPLETE` 时退出 1，同时输出结构化回执及摘要。先核对 `blockers` 和 `limitations`，再分别执行导出及报告。如果用 `&&` 串联，遇到未完成结果就会跳过后续命令。保留原始封存、首错和原评。公开材料仅用脱敏数、摘要及仓库相对引用。

### 阅读报告

每臂保留计划数、已执行数、可观察数、可判数及结果。区分容量拒绝、运行时缺失、观察缺口、自然压力前提未达、评分合同分歧和供应商故障。dev 导入遇容量阻断时窗口判 REJECTED。因输入无法核验或恢复阻断而提前停止的样本，保留实际前缀并将窗口判 UNKNOWN。pi 缺少维护开始记录时，成功信号没有完成率分母。旧原话退出后 OPEN 承诺仍可留有答案。自然遗漏为零时，修复率不适用。正文退出、是否实际读回原件、是否必须回源及正确使用各自取证。

三臂配置、回读、接入和评分预检已交付，原三臂实跑回执仍为 INCOMPLETE，保留两项容量缺口。ProkBot 在 32,768 的实际请求超限，较大窗口的非审批角色缺输出上限观察，因此共同可行窗口尚未确认。Secretary 的固定 dev 历史在 100,000 的第 22 条导入出现容量阻断。单独的原生 dev 复测完成 46/46 条投递。#125 原版校准 E 已在 S 的 100,000 窗口核对相同 ENVIRONMENT 材料、退出及重启后切片回读。原版与预算修订版的后续结果分别见下文。

脚本用量及控制应答用于核对接线。历史 LongMemEval 检索组件有自己的协议。v3 cleaned S 的计划分母保留 6 道 dev 与 50 道 smoke，包含阻断题，预检使用符合条件的 dev 输入。实际样本分母与缺面见[数据和评分证据](fix/evidence/issue7-measurement/L.md)及[组合证据](fix/evidence/issue7-measurement/integration.md)。

### #125 的 100k 扩展

[方案](fix/fix_20261213_issue125_prokbot.md) · [实测和首错](fix/evidence/issue125-calibration/X3.md) · [可提取配置与脱敏回执](fix/evidence/issue125-calibration/X3.json) · [H2 / K](fix/evidence/issue125-calibration/local-pr.md)

历史 H2 `af8a328` 固定 Secretary S2 `a0c0bb3`。该校准结果只适用于原冻结。新运行按当前受测版本重新冻结。停续、dev、配对 Secretary 与模式检查分别从 [K](fix/evidence/issue125-calibration/K.json) 逐批提取配置。历史重算用各自实测提交。100k 脚本共同窗口只适用于预算修订版对照。原版结果及配对、超长、连续输入证据分别保留。

每批单独提取一个 `config` 到本检出新的私有文件。原版不填 `prokbotVariant`，修订版必须为 `native-budget-v1`。两者禁止混批。修订版要求在上述安装根有独立的 `prokbot/native-budget-v1/runtime.json`、缓存、镜像和清单，须经本地许可和 [X1 核验](fix/evidence/issue125-calibration/X1.md)。缺失或漂移时停止，不得复制原版描述或换标签。需要原版时使用原版清单和原检出。处理历史封存要按每批记录的提交恢复。

1. 先提取修订版 `short2` 的配置。仅 `routes` 用已核验的私有题包校验本地工具沙箱，外部服务和正式评分关闭。在第一条运行中 `stop`，核查 `STOPPED`、首封存和资源释放，换进程 `resume`。短演练不判窗口可行。
2. 新域运行修订版 `synthesis-check-v1`，一次自然等待和同域重启。验证非空提交和重启保留，以 `receipts[0].nextWaitSeconds` 确定原版、修订版两组长样本的 `maxSteps` 与 `maxDurationMs`（秒数乘 1000）。无实证则停止 ProkBot 长跑。
3. `paired-v1` 固定同一 22 条投递、两次机会，四组分域串行。随后两版各用新域运行 `ultra-v1`。每批用新的 UUID。脚本在回复前按相同规则核算输入加预留，普通请求 4,096，审批 16,000。超 100,000 时返回 422 并锁止。缺预算仍为未知。读取 `report.json` 中 `samples[].observation` 的逐请求预算、维护提交、持久压缩、连续请求退出与恢复，通用压力结果另列。原版、修订版与 U 均不得合并计数。
4. 连续长输入单列，修订版和原版依次在新域使用 [V.json](fix/evidence/issue125-calibration/V.json) 的两份配置。`continuous-v1` 为 10 批各 2,000 行库存。仅在第 5、10 批后各留一次固定维护机会。逐次核对压缩归档、采用、后续 Main 请求及原生观测的 `budget.batches[].timing`，计时定义及边界见 [V 实测](fix/evidence/issue125-calibration/V.md)。保留此前超窗证据。

遇扩展 ProkBot 的 `INTERRUPTED`，停止、核归属并保全原运行目录及首错。仅在两个派发开关都关闭时取证。首次保留 `proof` 到独立私有记录，第二次以该摘要比对。仅能确认可核验的前缀、未知项与未发后缀，禁止续发、重跑原生失败或当作正常封存。

```sh
BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1 \
  npm run --silent benchmark -- measure-v3 prefix --run "$RUN"
BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1 \
  npm run --silent benchmark -- measure-v3 prefix --run "$RUN" --sha256 "$PROOF"
```

## Measurement v2

历史三系统数据驱动入口见 [measurement v2 操作指南](issue122-stage-d/operator.md)。

## Measurement v1

以下保留 v1 的六事件回归合同。

`measurement-v1` 将原生目标执行和独立评分分开，不设置调用次数、总 token、费用或总用时预算。费用可根据已采集的用量粗估，缺费用数据不会阻断。窗口使用模型原生设置。由传输空闲和原生进度停滞检测处理故障。

在非部署检出使用 Node 22 和 PostgreSQL 18。Prok 使用显式配置的专用无挂载 Lima 虚拟机和固定 Host/executor 镜像。配置中仅引用私有凭据文件，另提供 `BENCHMARK_HERMES_ROOT` 和 `BENCHMARK_HERMES_PYTHON`。`BENCHMARK_PROKBOT_CONFIG` 选取已有私有虚拟机配置。Secretary 使用独立沙箱和数据库。

新建 JSON 配置，设置 `schema: "measurement-v1"`、`model: "deepseek-v4.1-flash"`、`endpoint: "https://opencode.ai/inference/go/openai/v1/chat/completions"`，使用 `examples/secretary-questions-v2-live.json` 的六事件 `timeline`，省去旧配额字段。先从干净检出冻结。

```sh
npm run benchmark -- measure prepare --config /absolute/private/config.json
npm run benchmark -- measure run --run RUN_UUID
npm run benchmark -- measure grade --run RUN_UUID --controls /absolute/private/withheld-controls.json
npm run benchmark -- measure report --run RUN_UUID
npm run benchmark -- measure export --run RUN_UUID --out /absolute/private/export
```

先封存 Prok 再启动 Secretary，配对运行期间不输出答案。两臂各用全新数据域。事件四后等待原生静止，执行声明的边界并记下身份。已采集答案可在维护未成功时评分。中途失败的臂仍保留在分母。

`run` 仅能启动一次。失败运行保留已有轨迹及首错，不可重演未经确认的投递。`measure stop --run RUN_UUID` 请求关闭所属进程。导出可用 `--bundle PATH` 报告或重评。原评默认保留，显式 `--grade ID` 选择诊断评分。传输或结构错误最多尝试三次，有效低分及不合格校准填写原结果。同日同一配对批次、reader、模型、提示、规则及控制未变时可复用准入。返回身份漂移使批次无效。

重评时设置 `BENCHMARK_DISABLE_TARGET=1`，离线报告再设 `BENCHMARK_DISABLE_JUDGE=1`。原子事实指标须同时提供执行与评分覆盖。历史操作运行各用原合同，原生默认条件单列。C16 与架构排名也单列。
