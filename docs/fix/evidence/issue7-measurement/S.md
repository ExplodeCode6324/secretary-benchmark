# #7 S · Secretary 独立观察 / Isolated Secretary observations

[计划](../../fix_20261213_issue7_measurement.md) · [Plan](../../fix_20261213_issue7_measurement.en.md) · [S API](../../../../test_case/online/benchmark/measurement/v3/secretary/index.ts) · [S tests](../../../../test_case/offline/benchmark/measurement-v3-s.test.ts) · [R](R.md) · [M](M.md)

2026-12-13 · S `e5914545fe30a599f408a7a18adea49268f0ff7c` · [Core ecea5c2](https://github.com/ExplodeCode6324/Secretary/tree/ecea5c2df5606db218452c4815b251ae09a31b8a) · macOS · PostgreSQL 18 · Node 22.22.0 · npm 10.9.4

## 接线 / Integration

在 F 冻结前用 `secretaryProfile(32768)`、`secretaryProfile(64000)`、`secretaryProfile(100000)` 或 `secretaryProfile(1000000, "native")`。本轮统一 deepseek/deepseek-flash 目录参数和 R 回环脚本。仅允许 scripted。每个独立样本用新目录。S 的绝对路径 `domain` 与 R 的 evidence 目录同级，在本检出 `.local/benchmark/` 内。I 提供真实指纹与禁止可见材料检查。测试中的 fixture 摘要只用于隔离验证。完整配置见 S 测试的 example 和 facility。

Choose one profile above before freezing with F. Use the pinned catalogue and R's scripted endpoint. Each sample gets a fresh absolute domain next to its evidence root under this checkout. I supplies the real fingerprints and visibility guard. The test's example and facility use synthetic digests only.

```ts
let adapter: ReturnType<typeof createAdapter>
const capture = await startCapture({
  run, position, assertWire, script, signal,
  onRequest: (request, observing) => adapter.onRequest(request, observing)
})
try {
  adapter = createAdapter({root: domain, run, capture, position, fixtures, signal})
  try {
    const step = (key: string, fn: () => Promise<Frame>) =>
      run.dispatch(key, position(), async () => {
        const state = await fn()
        return {state, watermark: state.watermark}
      })
    await step("boot", adapter.prepare)
    // Update the phase and sequence before each subsequent step.
    await runScenario(adapter, step)
  } finally {
    await adapter.stop()
  }
} finally {
  await capture.close()
}
```

- I 在每个派发前更新 phase 和 sequence，交给 R 先写预留，再调用 prepare、deliver、observe、advance、restart。每条 Delivery 返回增量 wire、当步独立 receipt、持久接收的 received、累计 bindings 与 links、诊断和宿主快照。用 `boundaryCases(mode)` 配合 `boundaryScript(mode)(request, delivery, previousFrame)`，每域新建一次脚本。G 直接用 `ownWriteResult`，只读材料按可见时刻调用 `exposeResource`。L 用 `longMemEvidence(frames)` 检查投递、模型消息、工具调用和 API 可见持久消息。静态 Task 工具定义也含 answer 字段，完整原文另由 R 校验诱饵。语义时间保留在投递信封，正文中的历史时间与角色原样发送，未调整系统时钟。
- Set position before each dispatch. R reserves the action before invocation. Each frame carries incremental wire captures, the independent route receipt, durable input readback, cumulative bindings and links, diagnostics and host snapshots. Use a fresh boundary script per domain with the current delivery and previous frame. G obtains native effects and exposes body-only resources at the declared cutoff. L audits the messages, tool calls and durable API-visible timeline. R checks raw canaries separately because Task's static tool schema has a literal answer property. Delivery timestamps preserve the declared semantic time. Historical times and roles in the text stay intact. The clock stays real.
- `restart()` 更换 Core 进程、实例和令牌，保留 PG、会话、同一宿主台账。跨控制器只在 R 已验证可续发、正常 stop 及整个数据域指纹一致时使用 `recover: true`。旧调用有宿主工具时拒绝跨控制器恢复，以免遗失或重演副作用。每次启动复核两套锁与依赖。停止时核验进程组、关闭工具桥，按 PG 归属停库。私有 PG 配置、口令、数据域、目标 stderr 不进入公开回执。
- Restart rotates process, instance and token while retaining PG, session and the controller's ledger. Cross-controller recovery requires a verified R resume, clean stop and identical domain inventory. It refuses prior host-tool calls to avoid losing or replaying effects. Each boot reverifies the two locks and dependencies. Stop checks the process group, closes the tool bridge and stops the owned PG. Keep private database settings, credentials, target data and stderr out of published evidence.

## 证据边界 / Evidence boundaries

- 仅隔离 worker 加载新版产品。启动使用 App.open、角色配置与 serveCore(pump=false)。Master 走 owner messages，非用户输入用 host.accept。沿用 v2 的 Main 工具接缝与独立 SandboxLedger。投递和冻结的 advance 允许原生 settle、等待 withdrawalIdle。activitySnapshot 只报告 advance 静止。旧 reader、app.store 和 journal 私有结构均不参与正式观察。宿主通过 owner HTTP GET 读取 v4，按独立游标翻页、复查调用详情、核对同水位及完整事务，遇并发提交或过期重读，最多四轮。分叉、换域拒绝。OBSERVED 只表示观察及其关键关联可用。issues 和原始 DTO 保留字段级 unknown、unavailable、truncated。召回候选、选择或原件片段不代表已被模型使用。
- Only the confined worker loads the new product. Startup uses App.open, role settings and serveCore with automatic pumping disabled. User input uses owner messages, other input uses host.accept. The v2 Main tool seam connects to the isolated ledger. Delivery and frozen advancement use native settle and withdrawalIdle. Only advance checks activitySnapshot. The observer uses owner HTTP GET. It has no dependency on the legacy reader, app.store or journal layout. It rechecks call detail, all page cursors, shared watermark and contiguous transactions, rescanning up to four times on movement or stale cursors. Forks and domain changes fail. OBSERVED covers acquisition and key links only. Keep field-level gaps in issues and raw DTOs. Recall candidates, selection and source slices alone cannot establish semantic use.
- R 在回复 Main 之前等待同水位 memory 全页与 IN_FLIGHT 调用。S 通过真实请求 JSON 摘要、唯一调用、投影版本和前后事务链绑定 `core.requestMemory`，另存独立证据。后续按原始字节、重序列化、十进制长度、媒体类型、分段与 4096 字节分块核对。预算同时复查目录、五角色参数、阈值、摘要重试及实际请求。脚本 usage 不代表真实计费或容量。
- R waits for a complete same-watermark memory read and in-flight Main call before replying. S binds each page set by the actual request digest, unique call, projection revision and cursor ancestry. Post-turn checks compare raw bytes, reserialization, decimal length, media type, segment hashes and 4096-byte chunks. Budgets reconcile catalogue, all five roles, thresholds, summary retries and actual requests. Scripted usage does not measure provider costs or live capacity.
- 两模式检查任务、执行及实际 Task 包，保留 source、revision、限制和工具。更新者缺失为 UNOBSERVED。另复用 [#146](https://github.com/ExplodeCode6324/Secretary/blob/ecea5c2df5606db218452c4815b251ae09a31b8a/docs/fix/evidence/issue146-task-mode-world-admission/verification.md) 同版隔离用例，验证两模式子进程、文件、凭据、Core 及模拟 PG 端口边界。其 fixture 内部状态与模拟批准只用于隔离测试。S 的 strict 实测停在 WAIT_AUTH。World 经批次、操作、授权和来源核对自动事实、纠正、定向撤销、重复待审和继续处理。人工依据字段和实际批准分列。
- Both modes check task and execution views against the actual Task packet, provenance, revision, restrictions and tools. A missing updater stays UNOBSERVED. The pinned #146 fixture separately tests subprocesses, files, credentials, Core and a simulated PG port in both modes. Its internal state and test authorization apply only to that fixture. The real S strict case ended at WAIT_AUTH. Batches, operations, authorizations and sources independently established automatic admission, correction, directed undo, deduplication and continued work with review pending. A manual approval basis is separate from an actual grant.

## 验证 / Checks

```sh
T=test_case/offline/benchmark/measurement-v3-s.test.ts
node --import tsx --test --test-concurrency=1 "$T"
BENCHMARK_V3_S_RUNTIME=1 node --import tsx --test --test-concurrency=1 "$T"
BENCHMARK_V3_S_DUE=1 node --import tsx --test --test-concurrency=1 "$T"
BENCHMARK_V3_S_RUNTIME=1 node --import tsx --test --test-name-pattern='supplies M' "$T"
npm run check
git diff --cached --check
```

#146 独立回归命令，Q 为本检出下全新私有目录。The separate #146 check uses a fresh private directory in this checkout.

```sh
Q=$(mktemp -d "$PWD/.local/benchmark/issue7-s/fixture-XXXXXX")
env -i HOME="$Q" TMPDIR="$Q" PATH="$(dirname "$(command -v node)"):/opt/homebrew/bin:/usr/bin:/bin" TSX_DISABLE_CACHE=1 LANG=C node --import tsx --test --test-concurrency=1 sut/secretary-v3/test_case/offline/issue146/world-isolation.test.ts
```

首次失败保留在私有验证目录。首个实投遇 S_WIRE_SEGMENT，pi-ai 0.87 创建两个值为 undefined 的缓存参数，Core 分段各记 `{}`，实际序列化省略。现在只对这两项显式建模。Task 脚本原先在反馈后重复提案，改成每次投递只触发一次。重启后 pending.created_at 来源是操作更新时间，稳定字段逐项比较，两个原始时间均保留。恢复反例先触发 V3_ALREADY_DISPATCHED，改用新键再证数据域漂移。中途类型检查发现可空 reads、Plan 引用和并行包未就绪，已修复。首轮生命周期退化为 UNRESOLVED，实测步骤末投影版本晚于请求。追加 R 回复前读取后，首次断言又发现前四次无头请求没有投影版本。仅在确认无工作记忆段且无已投影目标时允许 null。复验两个观察点均 EXITED，删去一组请求页面即 UNRESOLVED。

First failures remain private. The initial wire-segment mismatch came from two undefined cache parameters in pi-ai 0.87. Core hashes each as `{}` while JSON omits them. Only these two omissions are modeled. The Task script initially repeated proposals after feedback and now runs once per delivery. Pending created_at follows the operation update time across restart. Both raw values remain available while stable fields are compared. A duplicate dispatch key initially masked the recovery-drift test. A fresh key reached the intended rejection. Interim type checks exposed nullable reads, a missing Plan import and unfinished sibling packages. These were resolved. Initial lifecycle observations were UNRESOLVED because post-turn memory had advanced. The first pre-reply check then exposed null projection versions on the four initial headerless requests. Null requires both an absent memory segment and zero projected targets. Both observations now report EXITED. Removing the matching request pages yields UNRESOLVED.

| 范围 / Scope | 结果 / Result |
| --- | --- |
| 默认 / Default | 3 PASS · 9 opt-in skips |
| RUNTIME，真实 Core 与新 PG / real Core and fresh PG | 11 PASS · 1 DUE skip · 104.8 s |
| DUE，自然到期 / naturally due | 4 PASS · 8 runtime skips · 311.6 s |
| 去重覆盖 / Distinct S tests | **12/12 PASS** |
| 固定产品隔离回归 / pinned #146 fixture | **7/7 PASS** |
| 类型、格式和差异 / types, formatting and diffs | PASS |

DUE 两次实测均保留提取首错，等待原生五分钟重试到期后连续两次 GET，水位、调用和作业未变，新增请求为零。第二轮已含回复前观察，之后仅增加启动锁复核和延迟加载 schema。RUNTIME 末轮含两项启动变动，覆盖 12 条路由、先写后超时、缓存临界与超限、双模式、重启与跨控制器恢复、合成历史信封及四次压力输入。M 观察到延续前四个完整周期及两处退出。所有测试设施已关闭，专属目录未遗留 postmaster.pid。Linux Landlock、真实模型、自然对齐修复、真实人工批准、LongMemEval dev 与 smoke、正式评分、跨系统比较和 NAS 恢复在本包均为 NOT_TESTED。I 负责代表 dev 接线与组合封存。

Both DUE runs preserved the initial extraction failure and waited for the real five-minute retry deadline. Two consecutive GET sweeps preserved cursor, calls and jobs with no new requests. The second included pre-reply capture and preceded only the added startup pin check and lazy schema loading. The final RUNTIME pass included both startup changes. It exercised 12 routes, an applied write followed by a timeout, cached budget boundary and rejection, both task modes, process and controller recovery, synthetic historical delivery and four pressure inputs. M saw four completed cycles before continuation and two observed exits. Test facilities stopped with no residual postmaster.pid in the dedicated directories. Linux Landlock, live models, natural alignment repair, actual owner approval, LongMemEval dev and smoke, formal scores, system comparisons and NAS recovery remain NOT_TESTED by S. I owns representative dev integration and combined sealing.
