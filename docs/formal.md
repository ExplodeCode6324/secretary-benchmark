# #8 独立实验单元

每个分支的每次重复是一组独立题目。执行器按计划逐臂运行，一个实例即可。每臂结束即落盘。可在第二个终端交错评分，也可最后统一处理。记忆表现、维护成功与否和旧预检结果都不决定能否开跑。

递归检出并运行 `npm ci --ignore-scripts` 后，可用 `npm run test:units` 运行公开离线自测，无需私题、模型密钥或虚拟机。

## 快速开始

先完成下方一次性准备，在干净的非部署检出根目录运行。下列批名对应示例工作配置中的 `batch`，每个新实验只建一次计划。

```sh
npm run benchmark -- units plan .local/benchmark/work.json
npm run benchmark -- units run replace-once
```

第二个终端可随时加入。它只读已封存工作结果，用独立凭据调用评分模型，无需占用目标实例。

```sh
npm run benchmark -- units watch replace-once .local/benchmark/judge.json
```

如需串行评分，或中途停止过监视，用下列命令处理当前可评项。不要同时运行两个评分进程。

```sh
npm run benchmark -- units drain replace-once .local/benchmark/judge.json
npm run benchmark -- units report replace-once
```

`report` 本身全离线，随时可看部分结果。只想验据用 `units check replace-once`，只想离线判题和重放已有评分用 `units score replace-once`。命令自动禁用无关通道。只有 `run` 可以调用工作模型，只有 `drain` 或 `watch` 可以调用评分模型。

## 一次性准备

需要 Git、Node 22.19+、Python 3、PG18 和[独立 Lima 运行库](prokbot-runtime.md)。从规范仓库递归检出，使用清洁终端，无 PG、Git、模型或部署覆盖变量。以下变量仅指本机已有的干净冻结检出和私题目录。禁止指向敏捷实例。Core 必须包含固定提交和递归 Pi 对象。

```sh
umask 077
npm ci --ignore-scripts
mkdir -p .local/benchmark/issue8-materials .local/test-credentials
git clone --no-checkout --no-hardlinks "$FROZEN_CORE" .local/issue8-core
git -C .local/issue8-core checkout --detach 0fd78858ae022308f0870ccd94bbc67276f65e8d
git -C .local/issue8-core submodule update --init --recursive
cp -R "$PRIVATE_G" .local/benchmark/issue8-materials/G
cp examples/units/*.json .local/benchmark/
```

- 仅首次复制，目标须为空。私题 G 含 b2、c2、c3 三目录。可用 `python3 scripts/restore-issue8-materials.py "$PRIVATE_7_ARCHIVE"` 从 #7 归档提取后选择输出目录中的 G。不要拷贝历史运行域或任何凭据入归档。外部 Core 使用 benchmark 的依赖，不在该检出安装 node_modules。仓库 v3 子模块留给历史协议。
- 编辑私有 work.json 中的批名、实验时间、截止时间和凭据文件名。工作与裁判使用同一 Go 账户下不同密钥、相应身份回执，位于 .local/test-credentials（目录 0700、文件 0600）。只给判题进程配置 judge.json 里的干净 Hermes 97a9ae8ee55d31bebce49f1fb6b5ef775323976a、Python 绝对路径和模型默认参数。returnedVersion 是服务实际返回的 model_version，未返回时用 UNKNOWN。
- 目标固定 300000 窗、DeepSeek V4.1 Flash，公告 1214，实服版本单列。P 使用 W16 的 native-budget-v1 修订版，非原版，摘要阈值 204000，工作 4096，原生审批 16000。计划中 `prokbotUnavailable` 非 null 时，表示缺少该环境，该计划只能产出部分结果。未开跑可修复环境后另建新计划。不会用其他版本替补。

## 停止、再次运行与读数

- 可用 `units run replace-once 2` 限本次最多新跑两臂。在命令返回后停止最稳妥。同批再次执行相同的 run 命令继续未触及的臂。已有工作目录或评分占位均不重发，异常退出也如此。不要改名补跑、删除占位或同时从多个检出派发。若报 UNIT_OWNER_UNCERTAIN，先核实进程和隔离域归属，保留现场，仍可离线出部分报告。
- watch 每 5 秒检查一次完成标记。有臂尚未结束时会等待，包括保留缺失的臂。要停在部分基线，请在工作进程已停且 watch 打印本轮摘要、进入等待后按 Ctrl-C，之后可 drain 或直接 report。
- 每批只跑一次裁判控制组（36 个样本共 42 项）。控制组中断或未通过会让整批语义项保持未判，仍可离线读确定性结果。单题请求中断后保留占位。新遇到配额不足会暂停本次评分，恢复额度后再用 drain 会跳过该题并处理后续题目。
- 私有 .local/benchmark/issue8-units/批名 下保留 plan.json、各臂的 end.json、evidence、score 和 analysis 快照。原始封存位于 .local/benchmark/formal-v1，对应运行和读者 ID。保留整个私有证据树。不得将原始题目、答案、模型回复或密钥提交 Git。
- 108 对分支单元，216 臂。每臂系统 399 个分支内观察加 6 个跨项。LD-M4-04 仅检查材料，TRK-SEP 等待关联域证据。看 within 的原分母与可判覆盖，结合缺失原因和 FAIL，不能把缺失当零分或只报完成子集。比较看 paired 和 confirmed，前者含同批版本未知项，后者只含已证同版。SP/PS/SP 与重复次序混杂，72 对 Secretary 先执行。部分结果不能外推完整基线。
