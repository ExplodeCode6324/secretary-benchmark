# 原生测量

[English](measurement.en.md) · [仓库首页](../README.zh-CN.md) · [计划与证据](fix/README.md)

## Measurement v3

v3 对原生 Secretary、pi + pi-hermes-memory 和 ProkBot 做有限窗口及生命周期预检。各系统在各自独立的数据域运行，由脚本提供应答。单臂通过说明所选适配、实际请求观测和重算在冻结条件下可用。私有题与 LongMemEval 的正式评分批次由 [benchmark #8](https://github.com/ExplodeCode6324/secretary-benchmark/issues/8) 承接。

### 准备检出

使用 Node.js 22.19+、npm、Git、Python 3，将 PostgreSQL 18 服务端工具加入 PATH。使用干净的非部署检出，检查两套 Secretary gitlink 及递归子模块。输入、运行设施和导出放在有明确归属的 `.local/benchmark/` 目录，私有文件仅属主可读写。源码指纹包含 HEAD。恢复需使用原预检提交、相符运行时及原数据域。

```sh
git submodule update --init --recursive
npm ci
npm run check
```

Secretary 启动独立的 PG18 实例。另两臂预先安装[固定版 pi](pi-runtime.md#prerequisites-installation-and-clean-verification)以及[授权的 ProkBot 与专用 Lima 虚拟机](prokbot-runtime.md#configuration-checkout-independent-reuse-and-cli)。`measurement/v3/native/profile.ts` 使用本机固定版布局 `~/.local/share/secretary-benchmark/issue122-native/`，其中 `pi/` 是运行时前缀，`prokbot/runtime.json` 是私有虚拟机描述。描述指定 Lima 传输、虚拟机名、Lima 目录、二进制位置和可选缓存位置。授权及运行材料保留在本机。固定版[私有题包](fix/evidence/issue7-measurement/G.md)清单和 [LongMemEval](fix/evidence/issue7-measurement/L.md) 语料及答案放在配置引用的私有目录。

### Secretary 角色预算

现役 measurement v3 只接受 `request-local-tokenizer-v3`。五个角色逐个设置 `generation.requestOutputTokens` 和 `generation.reasoning`（`low` 或 `off`）。仅摘要和对齐必须再设置 `generation.retryRequestOutputTokens`。角色上限为 `outputTokens`。每档须在角色和模型额度内，重试至少等于首档且不得超过扣除安全预留后的半窗。worker 逐项匹配 32 个变量。推理计入总生成，未知值保持空缺。

`secretaryProfile(100000)` 为脚本预检设置 100000 输入上限、4096 工具预留、5000 安全余量。Main 8192、Task 4096、摘要 8192 → 16384、提取 4096、对齐 4096 → 8192。其他脚本窗逐角色显式设置普通请求 4096、摘要和对齐各 2048 → 4096，输入上限为窗口减 4096，工具和安全分别为 512、1024。各角色上限取本角色最大档，对齐 off，其余 low。上述数据仅用于脚本，正式 #8 须另行冻结。

**本地候选。** measurement v3 已[固定 Core K2](fix/evidence/issue189-reader.md)（`ec24400a5b174a86322038fa36574f47fb9fa2eb`）。默认 F 和隔离 worker 使用此指针。当前检出从已核验的本地 Core 取得对象。发布前须在批准的远端验证全新检出可递归取得 K2，并通过复核和 CI。历史封存使用原提交与原始配置重算。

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

三臂配置、回读、接入和评分预检已交付，原三臂实跑回执仍为 INCOMPLETE，保留两项容量缺口。ProkBot 在 32,768 的实际请求超限，较大窗口的非审批角色缺输出上限观察，因此共同可行窗口尚未确认。Secretary 的固定 dev 历史在 100,000 的第 22 条导入出现容量阻断。单独的原生 dev 复测完成 46/46 条投递。#125 校准仍需核对相同 ENVIRONMENT 材料在实验窗内的投影、退出和退出后的请求。

脚本用量及控制应答用于核对接线。历史 LongMemEval 检索组件有自己的协议。v3 cleaned S 的计划分母保留 6 道 dev 与 50 道 smoke，包含阻断题，预检使用符合条件的 dev 输入。实际样本分母与缺面见[数据和评分证据](fix/evidence/issue7-measurement/L.md)及[组合证据](fix/evidence/issue7-measurement/integration.md)。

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
