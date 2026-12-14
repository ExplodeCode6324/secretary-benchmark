# #8 双臂私题运行手册

[English](formal.en.md) · [P3 计划](fix/fix_20261214_issue8_formal.md) · [H6 回执](fix/evidence/issue8-formal/H6.md) · [W 配置模板](../examples/formal/window.json)

## W3 选窗

由获授权的实发执行者在干净、非部署的候选检出中执行。调度者在各检出之间独占安排 PG18、专用无挂载 Lima 和服务访问。保留规范 origin、两个 SUT 及递归 Pi，核对 [R-B](fix/evidence/issue8-formal/R-B.md) 的 S 与三份 cold 封存。使用 Node 22.19+、Python 3、Git 和 `npm ci --ignore-scripts`。需要本机许可的 [ProkBot](prokbot-runtime.md) 的原版及修订版运行库。禁止借用部署实例、其服务与凭据，禁止从路径别名启动。

在本检出的 `.local/benchmark/` 下新建 0700 目录，将模板复制为 0600 普通文件。把 `batch` 换成从未使用过的 1–38 位小写字母、数字和连字符，首位不能为连字符。把 `coreRoot` 换成拥有三份封存的干净 S 检出的规范绝对路径。保留时点和截止，实际等待最多 180 步、180 秒。出站无进展 120 秒停止，明确未连接时退避 1 秒。两臂配置、材料和处理机会由程序生成并冻结。运行中保持代码、安装、配置和账务原件不变。

实发路由 `go` 仅取配置中的两个文件名，指向本检出 Git 忽略的 `.local/test-credentials/`，权限 0700/0600。由宿主验证工作密钥和同一 Hermes Go 账户的[有效账务确认](fix/evidence/issue8-formal/H2.md)。不读取 Hermes 私有配置。使用清洁终端，不导出模型密钥或 PG、Secretary、Git 覆盖项。回环验证时删除整个 `credential`，把 `route` 改成含 `kind=fixture` 和本机专属 `endpoint=http://127.0.0.1:PORT/v1/chat/completions` 的对象。回环服务必须由测试者控制。夹具不会生成选窗收据。

```sh
umask 077
export BENCHMARK_DISABLE_JUDGE=1
npm run benchmark -- formal window --config "$W_CONFIG"
npm run benchmark -- formal status --run "$BATCH"
npm run benchmark -- formal stop --run "$BATCH"
npm run benchmark -- formal resume --run "$BATCH"
BENCHMARK_DISABLE_TARGET=1 npm run benchmark -- formal window-report --run "$BATCH" --sha256 "$DECISION"
```

- `window` 一次完成。也可先用 `stock --config "$W_CONFIG"`，在原版核查后停下，再用 `resume`。两种入口二选一。原版 100000 先单独核原生 ProkBot。只有实际缺 cap、拒绝发生在出站预留之前、原始请求与停域封存可核，才结合 64000 和 32768 的 S 容量失败排除三窗。其他故障保留并停止。原版通过时选原版复验。两种分支都另冻两臂新域，保持相同私有种子和机会。修订版固定 `native-budget-v1`、100000，显式工作上限 4096、审批 16000。不得按成绩切换。
- `status` 在另一终端查看游标、首错、进程所有者、未决动作、请求状态和摘要。只在活动臂使用 `stop`，等动作结束、域已停、状态 PAUSED 才 `resume`。续跑前核原件和宿主效果。断电、未决预留或未证实停域时保留全部目录，双禁下用 H2 的 `formalPrefix` 对账，禁止直接重发。完整或失败的域均不重开。
- 在 `.local/benchmark/formal-host-v1/<batch>/` 保存本批专用种子、承诺、原版排除和逐臂封存摘要，H2 原件在同级 `formal-v1/`。另存输出的 `decision`，用双禁 `window-report` 重算。两臂均须完成 34 步、29 投递、两个来源上界、真实工具、角色、窗口、重启及后续请求。缺面记录在 `decision.json`。无返回版本记 UNKNOWN。只有真实 SELECTED 才将 0600 的 `selection.json` 与独立 `selectionHash` 交给 Core，摘要是解析后按原键序序列化的 SHA-256。须经调度验收才开 R-Core。保留首错、所有前缀及停域卷，原件和许可材料不得提交。
