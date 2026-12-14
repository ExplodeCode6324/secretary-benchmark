# P7 · 控制器故障注入 / Controller fault injection

2026-12-15 · B7 · `codex/issue8-p7-diagnostic` → `main` · Node 22.22.0

## 首次失败与修复 / First failures and fixes

- 在临时目录中同时放入仅含批次号的正式与诊断 campaign 头，正式 `status` 意外接受，断言报 `Missing expected rejection`。静态检查另发现后续槽位仅有预约或失败记录时，原顺序检查可能漏报。宿主修订 `f0154c9` 后，W 与 campaign 的两种入口均以 `FORMAL_HOST_MIXED_HEADERS` 拒绝混合头的 `status` 和 `stop`，目录摘要未变。后续槽位检查对单独存在的预约、首错、冻结或封存记录均报 `FORMAL_ALREADY_ATTEMPTED`。
- In the temporary runner strict `status` accepted a batch with both campaign headers containing only the batch ID. The assertion reported `Missing expected rejection`. Source inspection also found a gap in checks for later slots with only a reservation or failure record. After host revision `f0154c9` both entry points reject mixed W or campaign headers on status and stop, leaving the inventory unchanged. The suffix check rejects each isolated marker listed above.
- 夹具初次缺少 Core、Pi 源依赖，临时 HOME 与代码同根又触发 `PROTECTED_AGILE_CHECKOUT`，后加 CLI 子进程时缺少 common/report.ts。改为独立空 HOME、引用现有只读源码依赖并复制公共报告模块。原保护逻辑保留。
- The fixture initially lacked Core and Pi sources. Overlapping HOME and checkout then tripped the deployment guard. The additional CLI process needed common/report.ts. The corrected fixture separates the empty HOME from the code, imports source dependencies and copies the common reporting module. Deployment checks stayed active.

## 复验 / Verification

```sh
npm --offline --no-update-notifier run check
BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1 node --import tsx --test --test-concurrency=1 test_case/offline/benchmark/measurement-formal-diagnostic-fault.test.ts
```

类型检查通过。故障测试 7/7，含一项父套件，零跳过。构建与 cap 选择用纯函数。命令解析、误用正式与诊断配置、伪父证据及混合头走临时检出的 `formalCommand`。仅在解析工作入口的负例中临时打开目标参数通道，裁判始终关闭，未载入凭据，监测到的 fetch 次数为 0，未创建 H2 域。持有临时宿主租约时，独立 Node 子进程执行 `cli.ts formal diagnostic window-report`，退出码 1，仅报 `CONTROLLER_BUSY` 和摘要。另一进程写入槽位后退出，重取租约后拒绝原槽重发和跨控制器接管。

Type check passed. Node counted 7/7 including one parent suite, zero skips. Build and cap checks use pure functions. Invalid arguments, exchanged campaign configurations, forged parent evidence and mixed headers exercise the isolated `formalCommand` handler. Only negative work parser cases temporarily enable the target lane. The judge stays disabled. No credentials were loaded, the fetch spy recorded zero calls and no H2 domain appeared. A separate Node CLI process contending for the temporary lease returned exit 1 with only the busy reason and digest. A second process exited after reservation. Reacquiring the lease permitted neither a retry nor a different controller taking the slot.

**NOT_TESTED** · 本次使用开发中的工作树。完整候选复验、端到端续跑、原生服务及模型、真实凭据与历史封存不在此包内。This development-tree run excludes final candidate verification, end-to-end continuation, native services, providers, real credentials and historical archives.
