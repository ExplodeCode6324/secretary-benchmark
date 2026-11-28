# Issue 122 / Package D — native OpenCode Go work comparison

## Scope and plan / 范围与方案

Master selected OpenCode Go for the live comparison. Hermes implemented the work route and ran local fixture tests on benchmark baseline `82006d1`. The scheduler owns the independent verification, live dispatch and evidence.

Master 指定真实对照实验使用 OpenCode Go。Hermes 在 benchmark 基点 `82006d1` 实现工作路由并运行本地模拟测试。调度方负责独立验收、真实派发与结果归档。

1. Freeze an opt-in route, the Go catalogue release and tariff, and one accepted response ID. Leave the direct comparison defaults and old evidence formats intact.
2. Select the model in the actual target before serialization. Keep the existing broker, exact body and SSE, role budgets, isolation, claim and independent judge. Do not transfer the direct-only ProkBot native-wire exception to Go.
3. Check route and identity in receipts, smoke admission and portable verification. Exercise broker egress with a synthetic key and intercepted upstream, then run real native pi/Secretary against loopback fixtures. Check the original direct bundle's byte replay with both endpoints disabled.

1. 冻结 Go 路由、目录发行与资费来源及单一响应 ID；原直连配置与历史证据格式不变。
2. 目标进程初始化原生模型，从首个请求开始即使用 Go alias；不在 broker 改写请求。沿用 SSE、角色与事件预算、隔离、一次性 claim 与独立评分。ProkBot 的直连专属例外不能继承到 Go。
3. 核对回执、smoke/formal 配对及 bundle 校验；以测试凭据截获真实出站边界，使用 pi/Secretary 的 loopback 演练和历史直连报告重放作为分开的验收证据。

## Build and verification / 构建与验证

- `npm run check` and `git diff --check` passed. `operator-go-work`, `operator-prok-native-wire`, and `stage-c-go-workload`: 12/12. Selected comparison tests: 5/5. Selected broker lifecycle tests: 4/4.
- `d-rehearsal.ts pi smoke go-work`: 4 loopback calls, `SMOKE_ONLY`; `pi formal go-work`: 11 loopback calls including the native direct helper, `COMPLETE`; `secretary formal go-work`: 18 loopback calls, `COMPLETE`. Both original reports replayed byte-for-byte for each. The pre-change direct pi formal bundle also reproduced its two reports unchanged. These are fixture results, not measured answer quality.
- The first mock redirect was refused as a missing body; the implementation now records an explicit Go redirect refusal. The whole lifecycle test file's clean-tracked-checkout case refused this deliberately uncommitted candidate; rerun it on a clean candidate after scheduler review. No Go or judge eligibility, live model measurement, or ProkBot VM validation was attempted.

- TypeScript 与 diff 检查通过；定向用例 12/12、5/5、4/4。pi smoke、pi formal（含原生 direct helper）、Secretary formal 共分别发出 4、11、18 次 loopback fixture 请求，各自 JSON/Markdown 原报告均逐字节重放。历史直连 pi formal 的两份报告也保持逐字节相同；这些不是线上质量指标。
- 首次 mock redirect 被安全拒绝，但记为响应缺少 body；已改为明确的 Go redirect 拒绝。完整 lifecycle 文件中的 clean-checkout 用例按设计拒绝未提交候选；调度方可在干净候选上补验。真实 Go、judge 与 ProkBot VM 均未测试。

[Operator procedure and constraints](../native-comparison.md#opencode-go-deepseek-v41-flash-1017-explicit-opt-in). No new migration or recovery procedure: keep the old evidence and use the existing operator `recover-run`, `export-run`, and `report` flow. Scheduler review and live dispatch are separate gates.
