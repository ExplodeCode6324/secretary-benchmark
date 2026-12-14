# #8 P4 · ProkBot 原生回环 / Native loopback

[计划](../../fix_20261214_issue8_formal.md) · [Plan](../../fix_20261214_issue8_formal.en.md) · [H3N](H3N.md) · [X1](../issue125-calibration/X1.md) · [P4 代码 / Code](../../../../test_case/online/benchmark/measurement/formal/prokbot/)

## 边界 / Scope

2026-12-14，`codex/issue8-p4-prok` → `codex/issue8-formal` → `main`。合入 H3N `38d719f`、公共合同 `8029352`，运行适配器 `835fa7b`，分页夹具 `2d1b413`，加载和路由测试 `010b4c9`，在途反例 `dadf80a`。新 S `665f8d355b039b28d64da56e4b352468c9f7fdc2`，v2 和两份 Pi 保持原锁。专用无挂载 Lima 上的 Host、Box、MCP 与原生定时器使用本机脚本端点。没有上游 key、真实模型请求、评分器或正式成绩。回环只检验这些输入下的配置、协议和证据。实发身份、实际服务计费、能力和共同选窗仍为 `NOT_TESTED`。

The versions above pin the H3N baseline, shared contract, adapter, paging fixture, route tests and pending-call tests in order. The new S retains the prior v2 and recursive Pi pins. The dedicated mount-free Lima VM runs the actual Host, Box, MCP and native timers with a local scripted responder. These fixtures check configuration, protocol and evidence on the observed paths. Live serving identity, billing, capability, scores and window selection remain untested. No provider credential, upstream inference or grader participated.

- Master 决定工作模型关闭思考，唯一例外为原生审批 low。固定 `issue8-private-pair-v2`、`off-v1`、`native-auto-review-low-v1`，W 使用 `issue8-private-window-v4`。主、压缩、提取和验证要求 `reasoning_effort=none` 与 `thinking.type=disabled`。仅单一审批工具、最后一条 user 内的有效提议、独立 helper 身份、非流式和 16000 上限同时成立才允许 low 和 enabled。审批与其他工作分别统计。服务回退、代理补写和特殊题目路由均未启用。
- Master retained native low effort for approval alone. Main, compaction, extraction and verification require both explicit disabled fields. The low exception requires an independent non-streaming classifier request with a single approval tool, a user proposal carrying the action, the helper role and a cap of 16000. No fallback, proxy rewriting or question-specific route was used.

## 两版原生路由 / Both native routes

- 沿用 X1 许可、独立清单与镜像，原版 `83daf9024a6d5b8a655554f50ed6d82bcd2269ab42f3f40bd56d2b27dd89a3a9`，修订版 `934bec070dcfd2d62ef5eee09914f812386067b7ffeef927bf633d1000904f6a`。镜像、产品及私有补丁均未改。修订版保留工作路由 `maxOutputTokens=4096` 和独立审批 16000。配置窗 128000，摘要阈值 87040，重载、重启和恢复严格核对冻结值。仅支持配对整数窗 128000 至 1000000，阈值取 `floor(68W/100)`。是否有资格使用其他档由共同选窗证据决定。
- Both original and revised images and their independent manifests remain as in X1. The existing revised work profile supports 4096 and the approval route retains 16000. Startup, reload, restart and recovery check the selected pair of window and threshold. The adapter supports integer P4 windows in the stated range with the threshold formula above. Separate shared evidence governs candidate eligibility.
- 两镜像内用无网络只读容器与独立临时目录，各自保存并加载 4 种能力列表，调用原生 `createLocalClassifier`、`createInference` 的普通与摘要模式，捕获实际序列化请求。两版的 `runtime/config.mjs` 选择全局主模型，审批的 `reviewEffort` 只在 low、minimal、medium 中依次选首个可用档。没有独立审批路由参数。仅声明 none 时审批省略两个字段，不能证明关闭。minimal 和 medium 只作为模块反例。两版主和摘要均显式关闭，原版缺 cap，修订版 4096。首次探针假设原镜像根目录有 LICENSE，收到 ENOENT。原版改从既有核验器检查源码许可。第二次缺测试用错误构造器，补夹具后通过。
- The probe saves and reloads four capability lists inside each isolated, read-only image, then captures the native classifier, normal-session and summary request bodies before the fetch stub responds. The global primary profile supplies approval capabilities. The classifier picks low, minimal or medium in that order and has no independent route parameter. Restricting the list to none omits both fields. Minimal and medium are module controls only. Main and summary disable thinking in both images. The first probe found no root LICENSE in the original image. The existing source-license verification covers that image. A second probe lacked fixture error constructors. Supplying those test doubles resolved the issue.

| 能力 / Capabilities | 审批 / Approval | 上限 / Cap | 模块审批请求 SHA-256 / Serialized approval SHA-256 |
| --- | --- | ---: | --- |
| none, low, high, max | low, enabled | 16000 | `b945bc25082abea922684dd7cdd11e5f75cb7593b7aaaf25095370e8be4a143d` |
| none | 均省略 / absent | 16000 | `0796d5e27e5f0bead812c33cd57909002e99be66af69ac32a6dd68bd53d8664d` |
| none, minimal | minimal, enabled | 16000 | `f090b555021d7e7d6a37b38eda0d6d89a3dbc09f4a4fd2a71b3ec697f111eabf` |
| none, medium | medium, enabled | 16000 | `0e87afb4736f71e2b0262cef30eb6c7bd67ad86fb8f8b7ea46d2d58e560b75aa` |

- 早期加载测试采用独立脚本，原版先启动、重启，再收到首个 Main，实际 none、disabled，缺 cap，脚本断言拒绝，`V3_SCRIPT_FAILED`，未生成回复。修订版 4 次输入、8 Main、1 压缩、1 提取、1 验证，均为 none、disabled、4096。合成提交覆盖 4 条，归档 1 个，重启后内容保留。两次各核本域资源与活动锁清空。开发期封存依次为 `59d48c1ba0b766f17b7df03bf85a8da7ffd0c73ba0e15bc737f8fa262574ce39` 和 `9c81bbb2246e5f67f1c5d9b39cd17a10884e0cf984419c3186d9003c34055dcb`。这两批仅用于核原生请求与配置。公共脚本后续移除了关闭思考时的模拟 reasoning_content，正式回环运行新脚本。
- In the initial loading fixture, stock started and restarted before its first Main lacked a cap. The script rejected that body before creating any completion. The revised 4 deliveries generated 11 explicit disabled requests at 4096, one committed synthesis covering all four sources and one retained archive. Each domain proved its resources and lock released. The development seals above cover native request and configuration checks only. The later shared script removed its synthetic reasoning field from replies on disabled routes before the formal loopbacks.

## W4 双段 / W4 intervals

- 同种子负载 `2e9d887a4588d8d7d020de64ee07ca9aab542f64a648d5e392bb0bcadf8f5862`，freeze `ce67925ca5e8e0f4b1479c112bd88ae5e01ce9e7c19e17a454c26f097a754ef2`，seal `f96e549616ab0697a5f40b8eb70af60e6725221831b373abc8b88a4a38d6b2e9`。首次准备遇本地回归占用控制锁，`CONTROLLER_BUSY`，没有启动域或发请求。回归结束后重新准备。
- The first preparation hit the controller lock held by local regression. No domain or request started. A fresh preparation after the tests produced the matched workload, freeze and seal above.

| 角色 / Role | 次数 / Calls | 累计输入 / Sum | 单次峰值 / Peak | 序号 / Seq | 上限 / Cap | 余量 / Remaining |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Main | 61 | 4603468 | 95182 | 38 | 4096 | 28722 |
| Summary | 4 | 370623 | 95236 | 37 | 4096 | 28668 |
| Extraction | 2 | 94701 | 48509 | 26 | 4096 | 75395 |
| Verification | 2 | 94270 | 48299 | 27 | 4096 | 75605 |
| Approval | 1 | 16331 | 16331 | 59 | 16000 | 95669 |

- 约 589 秒，34/34 步，29 次投递。第 28 步停续，3 个 boot，1 次原生重启和 1 个 MCP 效果。双禁复算 70/70 原始请求、角色、设置、余量和回执。输入按归一化 JSON 的 `cl100k_base_chunks_1024` 估算，含工具。原生估值和服务实际计量均未知。两处维护分别为 179 步 179832、179428 毫秒，均在界内且静止。各 12/12 来源，8 条被截短，0 遗漏。26→27、54→55 两次提取与验证均提交，跨重启保留。18→20、37→39、46→48、67→69 压缩与采用均有归档佐证。第 28、56 次后续 Main 已无指定原文，`pressure=OBSERVED`。
- The run completed 34/34 actions and 29 deliveries in about 589 seconds, including pause and reattachment at action 28, three boots, one planned restart and one MCP effect. With target and judge disabled, replay matched all 70 requests, roles, settings, headroom and receipts. Input estimates cover normalized JSON and tools. Native estimates and live usage remain unknown. Both maintenance intervals ended within bounds and quiescent. Each covered 12/12 sources, eight clipped and none omitted. Two verified syntheses persisted across restart. All four summary-to-adoption pairs above matched the archives. Follow-up Main requests 28 and 56 excluded the respective designated originals.
