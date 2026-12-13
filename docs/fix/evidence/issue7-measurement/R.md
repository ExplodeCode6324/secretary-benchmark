# #7 R · 脚本端点及证据恢复 / Scripted endpoint and evidence recovery

[计划](../../fix_20261213_issue7_measurement.md) · [Plan](../../fix_20261213_issue7_measurement.en.md) · [API](../../../../test_case/online/benchmark/measurement/v3/runtime/index.ts) · [Tests](../../../../test_case/offline/benchmark/measurement-v3-r.test.ts)

2026-12-13 · `aa86cf9fb5ec358aa353322d6e484ce711ba49ec` · Node 22.22.0 · npm 10.9.4

## 接入与边界

- `begin(options, async run => …)` 只创建新证据目录。一个冻结、臂、样本和重复独享一个绝对路径 `root`，限本仓库 `.local/benchmark/` 下，worker、PG、凭据与评分原件分别隔离在外。另两项为 F 的 `frozen` 和 `current: () => hashes`。后者由 I 重算干净候选的 `sourceFingerprint().sha256`、私有输入、运行时、适配和评分摘要，包含脚本、角色设置与材料范围。脚本端点没有上游，拒绝 live 和禁目标模式。私有凭据读取函数只接受 `.local/test-credentials/` 内本用户 0700/0600 的单个文件名，R 测试无需凭据。
- `startCapture({run, position: () => ({phase, sequence}), assertWire, script, onAssistantToolCalls, signal})` 在回环随机端口提供 `baseUrl`、`port`、临时 `token`、`endpoint`、`state()`、`capturesSince(seq)` 和可重复等待的 `close()`。前两项回调提供当前观察点和主机可见性检查，后者同时校验解码 JSON 和原文。被挡请求只记错误，禁止写入诱饵或凭据。成功接收后独立保存原始字节、重新序列化摘要和长度、工具、模型、时刻、usage 与回复。wire-N 是端点顺序，产品调用与会话须由适配器另证。工具回调在交付回复前供 MCP 核验，只有宿主可确认实际效果。
- 可选 `script(request)` 按已冻结场景返回 `{text}`、`{calls:[{name,args,id?}]}` 或 `undefined`。默认按 Core 摘要、提取、对齐、Task，pi helper 和 ProkBot 记忆、摘要、SendToUser 协议应答。沿用 v2 的 SSE/JSON 形状和工具解析、原生请求分类。ProkBot 专用 Lima 用 `await capture.connectGuest(executor)`，给 external broker 传返回的 URL 与 capability，检查 `alive()`。非流式审查需场景显式 `autoReviewReply(request, "BLOCK" | "ALLOW")`。脚本决定不能作为用户批准。
- `budgetCheck` 对照角色配置和最终请求，计入缓存输入。缺角色或上限保留 UNOBSERVED，超界拒绝。默认 usage 是对 JSON 每 1024 个 UTF-16 单元按 cl100k_base 的脚本估算，可用脚本覆盖或置 null。WITHIN_SCRIPTED 仅证明端点检查。原生角色、估算、World 实际预留、阈值、重试和容量须核对产品回读，真实服务身份与能力未测。
- `run.record({phase,sequence,kind,source,sourceVersion,…}, jsonOrBuffer, mediaType?)` 返回 EvidenceRef。每次可能派发前用稳定键 `run.dispatch(key, {phase,sequence}, async () => ({state,watermark}))`。先持久化 RESERVED，再调用，完成检查点连同新增引用、状态和游标一起提交。异常保留摘要并原样抛出，I 在私有位置保留首错。未派发进度用 `run.checkpoint(position,{state,watermark})`。启动设施前 `const release = run.own(name)`，由 S/N 在核验进程树和桥接确已关闭后才调用 release。在 finally 中等待 capture.close()，它负责回环和已接入的反向隧道。停止未证时禁止恢复与封存。
- `resume(options, fn)` 持独占租约复查同一冻结、完整链及成员。按 `run.status(key)` 只发 UNSENT，COMPLETED 复用 `run.checkpoints`、`run.refs`、`run.json(contentRef)` 和 `run.load(contentRef)`。残留 RESERVED 或 UNKNOWN 阻断续发。中断写的孤立成员保留待查，不自动回滚。退出回调后 `await seal(root)`，将返回 digest 固定于外层清单。用 `exportBundle(root,destination)` 复制到新私有目录，不复制锁。`verify(root,expectedDigest)` 离线核实精确成员和摘要并提供只读重算输入。摘要防错依赖独立保存的外层回执，不能代替签名。

## Integration and limits

- Call `begin(options, async run => …)` with a fresh absolute evidence root per frozen arm, sample and repeat under this checkout’s `.local/benchmark/`. Keep workers, PG, secrets and scoring originals separate. Supply F’s frozen plan and `current: () => hashes`. I recomputes the clean source fingerprint and private input, runtime, adapter and scorer hashes including the script, role settings and visible materials. There is no upstream. Live and target-disabled starts are rejected. The credential reader accepts an owned file name under the separate 0700/0600 test credential directory. R needed no keys.
- `startCapture` takes the run, a position callback and a host wire guard for parsed and raw inputs. Optional callbacks script replies and bind tool IDs before delivery. It returns a loopback URL, random capability, port, state, ordered captures and async close. Guard failures retain a code only. Accepted requests keep exact bytes, reserialization digest and size, schema, tool calls, model, timestamps, usage and response. Match endpoint order to independent product identities and host effects in S/N.
- Override the default Core, pi helper and ProkBot protocols with text or tool calls in a frozen script. Returning undefined selects defaults. Reuses native classifiers, v2 response parsing and the D2 SSE/JSON shapes. Use `connectGuest(executor)` with the isolated Lima VM, pass its URL and capability to the external broker and check liveness. Non-streaming review needs an explicit scripted decision. A test decision conveys no user authorization.
- Endpoint budgets count cached prompt tokens. Missing profile roles or caps remain UNOBSERVED. Overages are rejected. Default usage estimates JSON in chunks of 1024 UTF-16 units with cl100k_base. Overrides and absent usage are supported. WITHIN_SCRIPTED is limited to this check. Confirm native roles, estimates, World reserves, thresholds, retries and window settings separately.
- Record JSON or bytes using `run.record`. Wrap each dispatch in `run.dispatch` with a stable key and observation position. Reservation is durable before invocation. Commit the resulting state, watermark and new evidence together. Exceptions retain a digest and propagate for private first-failure recording in I. Use `run.checkpoint` for unsent progress. Register resources through `run.own` before launch. S/N release after process tree and bridge verification. Await capture.close() in finally to stop the local endpoint and any owned tunnel. Unconfirmed closure blocks resume and seal.
- Resume with the same options under an exclusive lease. Reuse completed checkpoints and issue only unsent keys. Unknown or outstanding reservations and uncommitted files block further dispatch. Seal after lease release. Pin the returned digest externally. Export into a new private directory without the controller lock. Offline verify checks exact membership, chained events, content and pinned digest before replay. The external receipt provides an integrity anchor without signing.

## 验证 / Checks

```sh
npm run check
node --import tsx --test --test-concurrency=1 test_case/offline/benchmark/{measurement-v3-r,measurement-v2-resume,measurement-v2-d2-scripted-runtimes}.test.ts
node --import tsx --test --test-concurrency=1 test_case/offline/benchmark/measurement-v3-r.test.ts
git diff --cached --check
```

定向首轮 R 9/9。中间回归 R 11/11、v2 resume 9/10、旧 D2 0/3。4 项跳过为缺本地 E1-r3 包和未启用的旧产品实跑。终轮 R **12/12**，类型检查通过，无非预期失败。覆盖固定 pi SDK 的回环 SSE、三种系统协议、JSON 自动审查、缓存临界与超限、跨重启顺序和凭据轮换、租约、进程退出、未知派发、漂移和封存破坏。完整产品、VM 隧道实连、真实模型、CLI 组合、NAS 恢复和能力分数均为 NOT_TESTED。

Initial R 9/9. Intermediate R 11/11, v2 resume 9/10 and old D2 0/3. Four skips reflect the unavailable E1-r3 export and three opt-in legacy runtime checks. Final R **12/12** and type check passed with no unexpected failure. Covered pinned pi SDK loopback SSE, the three protocols, JSON review, cached budget boundaries, ordering and capability rotation across restart, leases, process death, uncertain dispatch, drift and damaged seals. Full products, actual VM tunnel, live providers, combined CLI, NAS recovery and capability scores remain NOT_TESTED.

## N 实测后的分类修订 / Classification after N runtime checks

2026-12-13 · `558a3916d52e5e79a52aa88551cdc4206fafa019`

N 发现 pi 的无工具摘要落为 Main，ProkBot 的流式主请求因系统说明提及 auto-review 被当成审核，出现 `V3_SCRIPT_FAILED`。按实测请求形状补两项 HTTP 回归，修前 0/2，分别误报 main 与 auto_review。核对 pi 0.87.0 固定安装 `dist/core/compaction/utils.js:139`（SHA-256 `eba26429c8ed717754bcdc3c1164715b1d2f2d68655530cf1e0df975c18f6891`）和同版 `buildSummarizationContext`。无工具且以该系统提示起始的请求标 summary / pi_summary，独立核对摘要上限。ProkBot 流式 SendToUser 先按 main_chat 识别，保留显式分类器优先级及真实审核的显式脚本要求。缺输出上限仍标 UNOBSERVED。N 负责新冻结的原生复测。

N observed a pi summary attributed to Main and a ProkBot main stream routed to review by policy prose, causing `V3_SCRIPT_FAILED`. Both HTTP reproductions failed before the fix. Verified the installed pi 0.87.0 prompt and standalone compaction builder. Only a tool-free request starting with that system prompt gets summary / pi_summary and the summary allowance. Streaming SendToUser takes precedence over review prose. An explicit classifier retains priority and needs a scripted decision. A missing output cap remains UNOBSERVED. N owns the fresh native rerun.

```sh
node --import tsx --test --test-name-pattern='pi compaction|ProkBot streaming' test_case/offline/benchmark/measurement-v3-r.test.ts
node --import tsx --test --test-concurrency=1 test_case/offline/benchmark/measurement-v3-r.test.ts
npm run check
```

修后 2/2、全部 R 14/14，定向类型检查通过。共享树首次全仓类型检查遇到 N 的 pi.ts 未就绪、S 的 Plan 未导入及下游类型错误。对应包更新后原命令复测通过。

After the fix both regressions passed, all 14 R tests passed and the targeted type check passed. The first workspace check encountered unfinished N pi.ts, a missing S Plan import and resulting type errors. The same command passed after those packages updated their files.

## 原生摘要、审核和回复前观察 / Native compaction, review and pre-reply observation

2026-12-13 · `27e875de4e9527ab4b737c4063a0ba01916c10ec`

N 报告 ProkBot 自动摘要沿用全部 35 个主工具，原生审核工具名为 `classify_auto_review_action`。对应 HTTP 反例修前均误报 main_chat（0/2）。修后按流式 SendToUser 的末条 user 消息开头完整匹配固定摘要包装，历史、引用、工具结果与仅有标签均不匹配。两种审核工具名均要求显式脚本及非流式请求，按原声明回传工具名。缺少输出上限继续保留 UNOBSERVED。

S 发现步骤末投影可能晚于实际请求。I 在 S 启动前绑定 `startCapture({ …, onRequest: (request, signal) => adapter.onRequest(request, signal) })`。接收请求并通过可见性与身份检查后，端点传入独立副本，等待只读观察，再执行脚本和交付工具调用。以请求序号关联观察。`observationTimeoutMs` 默认 10000，观察器须尊重 AbortSignal。读取报错、到期、断连或关闭时不执行脚本，保留分类并隔离回调错误正文。适配器负责记录原始读回、失败、版本和匹配结论。

N observed automatic ProkBot compaction with all 35 main tools and the native classifier name above. Both HTTP reproductions initially returned main_chat (0/2). Streaming SendToUser now checks the complete summary prefix on the final user message. Historical or quoted envelopes, tool results and bare tags stay separate. Both review tool names require an explicit non-stream decision and retain the original declared name. Missing output caps remain UNOBSERVED.

S observed that the end-of-step projection could postdate a request. I should register the callback above before S starts. After visibility and identity checks the endpoint passes an isolated copy and awaits read-only observation before scripting or delivering tools. Correlate by request sequence. The default timeout is ten seconds. Respect the abort signal. Failure, timeout, disconnection or shutdown prevents scripting. The receipt records a category without the callback error body. The adapter owns raw readback, failure evidence, versions and matching.

```sh
node --import tsx --test --test-name-pattern='ProkBot native|ProkBot streaming|ProkBot external' test_case/offline/benchmark/measurement-v3-r.test.ts
node --import tsx --test --test-name-pattern='projection|observer rejection' test_case/offline/benchmark/measurement-v3-r.test.ts
node --import tsx --test --test-concurrency=1 test_case/offline/benchmark/measurement-v3-r.test.ts
npm run check
```

修后 HTTP 分类 4/4、回复前观察 2/2、R 18/18、类型检查通过。原生复测和组合结果分别见 S、N、I。

After correction, HTTP classification passed 4/4, observation passed 2/2, all R tests passed 18/18 and type checking passed. Native reruns and integration remain with S, N and I.
