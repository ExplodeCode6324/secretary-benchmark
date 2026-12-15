# #8 P6 宿主修复 / Host revalidation

2026-12-15 · [计划](../../fix_20261214_issue8_formal.md) · [Plan](../../fix_20261214_issue8_formal.en.md) · [手册](../../../formal.md) · [Guide](../../../formal.en.md) · [后续隔离验收 / Subsequent isolated acceptance](P6-isolated.md)

**范围。** `codex/issue8-p6-host` → `main`，在 R9 计划回执及独立 H6 夹具提交 `9309fb87a784e3227b8602315d792b33ea461a57` 上实施。W04 退役，仅在原 P5 读封存。只改 benchmark。原作业、Core、输入、退避、截止和发送策略不变。

**实现。** H6 的 window 和 campaign 仅透传本轮两臂读取函数。日常 current 和每笔发送保持同步。退避回执完成后才启动固定线程，空环境，显式 Node 参数，只收一次性随机值。入口及其 io 依赖在启动前、退出后复核。沿用原 inventory 及根 `.bin` 排除。宿主同时核 S 余项及 P，再验整表、摘要、唯一回传和实际退出，按原格式合流。线程等候限启动线程起 5000 ms 和剩余总截止中的较小值，独立于原生到期后 5000 ms 的原门禁。异常和中止须先回收。此处依赖固定代码和导入审查，线程无操作系统级隔离。

按原闭包重编，复核租约、输入、清单、递归来源、身份、冻结、首帧、效果、活动、未决和回执。异步间隙禁止发送授权，最终核对到命令写入无让出。新增来源纳入工具和适配器摘要。原 worker 的拒绝分项、实钟及单调分段在命令后私有记账，按手册另核唯一启动事件。实钟门槛不扣诊断时间。

**本地离线结果。** Node 22.22.0。首次独立线程实读 16079 项，启动 68.53、读取 2495.12、投递至父回调 12.17、观察退出 0.46 ms。单样本不代表完整宿主。线程测试首次 4/5，测试期间误同时格式化线程源码，在预期的 nonce 负例前先触发 `FORMAL_INVENTORY_SOURCE`。未改门禁。固定源码后同命令重跑 5/5。末轮静态检查及聚焦 14/14 通过。覆盖实清单全等、白名单、异常回收、损坏回传、异步间隙活动与漂移、未决、重复、排期、缺证明、首错和只读复算。身份仅用合成记录。测试命令如下。

```sh
BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1 node --import tsx --test test_case/offline/benchmark/measurement-formal-inventory.test.ts
npm run check
BENCHMARK_DISABLE_JUDGE=1 node --import tsx --test --test-concurrency=1 \
  --test-name-pattern='P6 retires|retry guard|fresh H2|dependency check|fixed worker|reject duplicate|parent failure|refuse missing|verified backoff|a recovery opportunity|a timely start|identity must match|H6 requires|H6 fault' \
  test_case/offline/benchmark/measurement-formal-{secretary-recovery,retry-host,inventory,h6,h6-fault,h2}.test.ts
```

**NOT_TESTED。** 本包未启动服务、PG、Lima 或真实派发。完整安装五对重验、迟启负例、两次实钟恢复、正常全链、准确提交复核、CI 及有条件的 W05 另行验收。若正常全链未触发重试，250 ms 最低启动余量只适用于两次恢复正例。

## English

**Scope.** Work on `codex/issue8-p6-host` targets `main` after R9 and the independent H6 fixture at `9309fb87a784e3227b8602315d792b33ea461a57`. W04 is retired and remains readable at P5. Only benchmark code changes. The original job, Core, inputs, backoff, deadlines and send policy remain unchanged.

**Implementation.** H6 window and campaign pass through the arm reader. Regular current and every send still run synchronously. The fixed worker starts after the durable backoff receipt with an empty environment, explicit Node arguments and a single nonce. The host checks the entry and its io dependency before launch and after exit. The original inventory excludes only the root `.bin`. While it runs the host checks the rest of S and P. The host validates the complete ordered list, digest, sole reply and actual exit before assembling the same settings format. The worker join has at most 5000 ms from thread launch or the remaining total deadline, whichever is smaller. The original 5000 ms native guard still starts at the scheduled due time. Failure and cancellation require cleanup. The fixed implementation and import review provide the boundary. Threads provide no OS sandbox.

The same closure recompiles the schedule. Checks cover leases, inputs, manifests, recursive source, identity, freeze, first frame, effects, activity, pending state and receipts. No send authorization is available during the asynchronous gap. The final comparison and command write are synchronous. Tool and adapter hashes cover the new sources. The worker refusal flags, wall times and monotonic intervals are recorded privately after the command. Verify the unique native start separately as described in the guide. No diagnostic time is deducted.

**Offline results.** Node 22.22.0. The first independent worker read 16079 entries. Startup, traversal, delivery through the parent callback and observed exit took 68.53, 2495.12, 12.17 and 0.46 ms respectively. This single observation omits the full host. The first inventory run passed 4/5. Concurrent formatting of the worker source triggered `FORMAL_INVENTORY_SOURCE` before the nonce test. The same command passed 5/5 with stable files and unchanged checks. The final commands above passed type checking and 14/14 focused tests. Coverage includes inventory equivalence, allowlists, cleanup, bad messages, new activity and drift during the asynchronous gap, pending and duplicate work, timing, missing proof, first refusal and sealed replay. Identity cases used synthetic records only.

**NOT_TESTED.** This work package started no service, PG, Lima or live send. The five full installation pairs, late case, two real-time recoveries, complete rehearsal, independent candidate review, CI and conditional W05 each require separate acceptance. If the ordinary rehearsal has no retry, the 250 ms acceptance margin applies only to the two positive recovery cases.
