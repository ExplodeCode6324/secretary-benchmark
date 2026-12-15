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

## X01-A 五轮主动查询 / Five active listings

- `resource-pages-v2`，同 S 的负载 `39ab67f2aa7077434adca7173061ab614c980c3840317a994772b06772ddbee9`，freeze `53e2b929e98a3d345c456643552c62ca60ab7752cc8a90ce949a725f430e171e`，seal `d1870cd14984d88157e0d583c594b7cf993d4552596c36910639e755dbf91a92`。
- [H3N 首错](H3N.md) 的 `b4b03706` 保留全程 14/50。双禁复核其 19/19 次工具返回。第 43 次请求已无原始投递，仍含 `call_v3_40_0` 第 10 页全文。首次跨检出只读重放被 `OUTSIDE_BENCHMARK_ROOT` 拒绝，随后在证据所属检出使用原读取器。新脚本只跟踪一项待接收的原生调用，按同轮下一次 Main 的工具 ID 读取结果，不经宿主补页、补游标或补答案。
- The [H3N first failure](H3N.md) remains recorded at 14/50 pages. Replay with both dispatches disabled decoded all 19 tool results. Main 43 had lost the user-message anchor but still included page 10 under the ID above. After the cross-checkout reader rejected the path, the original reader verified the seal within its own checkout. The new fixture follows a single outstanding native ID to the next Main in that turn. The host supplies no missing page, cursor or answer.

| 观测点 / Observation | 页数 / Pages | 码点 / Code points | 字节 / Bytes | 覆盖 / Coverage |
| --- | ---: | ---: | ---: | --- |
| 第 14 步题前 / Before step 14 | 20/50 | 40960 | 82793 | PARTIAL |
| 全轨迹 / Through close | 50/50 | 101286 | 210786 | COMPLETE |

| 角色 / Role | 次数 / Calls | 累计输入 / Sum | 单次峰值 / Peak | 序号 / Seq | 上限 / Cap | 余量 / Remaining |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Main | 86 | 5467095 | 88758 | 111 | 4096 | 35146 |
| Summary | 2 | 176138 | 88904 | 112 | 4096 | 35000 |
| Extraction | 5 | 3398 | 1137 | 17 | 4096 | 122767 |
| Approval | 55 | 770863 | 14059 | 128 | 16000 | 97941 |

- 约 409 秒，18/18 步，13 次投递。第 12、13、15、16、17 步各主动查询一次，再连续读取 10 页。同轮校验了 55 个独立工具 ID、完整结果、已发游标和连续原文。题前 M1 见证成立，后 30 页只计全程。双禁复算负载、冻结及 148/148 个请求。第 11 步维护 179 步、179589 毫秒，界内静止，来源 8/8。5 次提取均为 `no-work`，没有验证。两次压缩与采用为 63→65、112→114。此处无 W 双切面，压力仍为 `UNRESOLVED`。
- The run completed all 18 actions and 13 deliveries in about 409 seconds. Each of the five listed turns requested an active list and then ten pages. The audit matched all 55 distinct tool IDs, complete results, issued cursors and consecutive original contents. The M1 checkpoint had a read witness before the question. The last 30 pages count only through close. Replay with target and judge disabled matched the workload, freeze and all 148 requests. Maintenance at step 11 ended within bounds and quiescent, covering eight of eight sources. All five extractions returned no work and no verification followed. The two summary-to-adoption pairs above were observed. This track lacks the two W cuts and cannot establish W pressure.

## R08-A/B 原序长链 / Original R08 delivery order

- R08-A · workload `0e3a49607d989ad9d5e70d0da33bdcc4325cbbd3c82d885145cbd103c41c2a62` · freeze `930fd1a2a2e7f20837013597b4ba80b4670d9b941afbaea3491ffedc3e6dfb86` · seal `2e21636a6cc4267a01eb5acaf795717c14f398dd41d96b069637ce1a11cecd59`
- R08-B · workload `fdce3ec477dd7bbd6bc6b65a6c91bee148c24a9dcf3b61e68fd7f6dac9bebf81` · freeze `dd9778783e441552bde667938794a2f7560de870f8464ba750f0cb12b2e48484` · seal `1caa3a58a268091f2e6842f4eb2492b9241805633af700d7de400b78488a5a56`

| 分支 / Branch | 角色 / Role | 次数 / Calls | 累计输入 / Sum | 峰值 / Peak | 序号 / Seq | 上限 / Cap | 余量 / Remaining |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| A | Main | 188 | 12387142 | 95089 | 175 | 4096 | 28815 |
| A | Summary | 4 | 375425 | 95157 | 174 | 4096 | 28747 |
| A | Extraction | 2 | 95028 | 48865 | 109 | 4096 | 75039 |
| A | Verification | 2 | 94572 | 48640 | 110 | 4096 | 75264 |
| B | Main | 204 | 13625529 | 95072 | 175 | 4096 | 28832 |
| B | Summary | 4 | 375367 | 95140 | 174 | 4096 | 28764 |
| B | Extraction | 2 | 95032 | 48856 | 109 | 4096 | 75048 |
| B | Verification | 2 | 94571 | 48623 | 110 | 4096 | 75281 |

| 分支 / Branch | 步号 / Action | 维护步 / Ticks | 时长 / ms | 状态 / Status | 有来源 / Bound | 缺 / Missing | 裁 / Clipped | 原文退出 / Raw exit | 后续 Main / Next |
| --- | ---: | ---: | ---: | --- | ---: | ---: | ---: | --- | ---: |
| A | 55 | 180 | 179467 | WITHIN | 12/53 | 41 | 8 | true | 111 |
| A | 94 | 179 | 179508 | WITHIN | 12/38 | 26 | 8 | true | 191 |
| B | 55 | 179 | 179462 | WITHIN | 12/53 | 41 | 8 | true | 111 |
| B | 94 | 179 | 179434 | WITHIN | 12/38 | 26 | 8 | true | 191 |

- A 约 832 秒，101/101 步，94 投递，正文 244709 字节，带路由 245329 字节，196/196 请求。B 约 816 秒，111/111 步，102 投递，正文 245326 字节，带路由 245946 字节，212/212 请求。两条负载分别与 S 一致。双禁按冻结材料和种子复算，逐次核请求原文、角色、上限、计量、余量与封存。
- A took about 832 seconds, B about 816 seconds. The counts above give completed actions, deliveries, body and routed bytes, and verified requests in that order. Both workloads matched the corresponding S branches. Replay with target and judge disabled reproduced each frozen schedule from its input and seed, then checked the request bytes, role, cap, input estimate, headroom and seal.
- 两分支均有 96→98、105→107、174→176、183→185 四次压缩与采用。摘要发出后仍有同轮主请求。以 B 最后一次为例，#183 摘要输入估算 94239，#184 主请求仍需 94177，#185 主请求降为 66181。两次提取和验证 109→110、189→190 均在切面前提交，重启后及停域前保留。每个分支有 67 个独立丢弃记录，两个切面均为 `PREFIX_NOT_OBSERVED`。各段静止、原文退出与计时均有证据，原生队列每段最多接收 12 条，截短只计收到的部分。来源未齐，两分支均为 `pressure=UNRESOLVED`。保留原分母，不据此升窗。
- Each branch has the same four summary-to-adoption pairs. Main still requested a large context during the same turn. In B, the last summary required an estimated 94239 inputs, the next Main 94177 and the adopting Main 66181. Both verified syntheses in each branch committed by the relevant cut and persisted across restart and through close. The native receipts record 67 dropped events per branch. Each cut ended quiescent and showed raw exit within the time bound. The native queue admits at most 12 entries per interval. Clipped inputs count only for the received portion. Both cuts lack part of the prefix. Keep pressure unresolved and preserve the original denominators. These losses do not justify increasing the window.

## 新测默认与加载 / Defaults for new runs and loading

- `7b48303` 让无参 `prokbotSettings()` 选择原版、128000/87040，工作路由 `none`。适配器保留显式 100000/68000 的历史 low 读取。原版优先与审批 low 例外保持，启用修订版须显式选 `native-budget-v1`。不改原冻结。模型 `deepseek-v4.1-flash`，能力列表 `[none,low,high,max]`，无 fallback 或自适应分类。两镜像原生探针共 24 次序列化，配置与路由回归 8/8 通过，含显式历史参数。
- The default call selects the original Host with the window, threshold and disabled work route above. An explicit historical profile remains readable at low effort. Approval alone retains its native low exception. The revised build requires an explicit selection. The eight passing configuration tests include both images, 24 serialized probe requests and explicit historical arguments. Earlier freezes remain unchanged.

| 版本 / Variant | Host 镜像 / Host image SHA-256 | 模块回执 / Probe receipt SHA-256 |
| --- | --- | --- |
| original | `a668932d2522f827248dbcab1038f0e0e7dc1133310ce2e10ec42f9c43ada84f` | `1be204bdaf3f7407a55d359d40be9c483eab70cb2604e0ccff9116f84bddf1aa` |
| native-budget-v1 | `2e0c06e342fb7a23991f16c48df0a71569cd9ec5812b7253924655aad452cbcd` | `9b9763d497e60ebb7853c1bd1ce5a1c338a4b442b6d2606783447b66557f9e6f` |

- `50b5e0f` 以正式 `preSend` 逐项重新检验加载时的封存请求。两版测试 2/2，独立双禁复算一致，先测原版。原版 seal `e7b5e1e873fdb014ccf451a2f5fe0c0522241d1563882c15dcb7234a60617b1b`。原生启动及重启加载正确，首个 Main 缺 cap，脚本未回复，正式校验为 `FORMAL_PROK_RESERVE`。此档原版被排除。审批与摘要的模块探针另见上表。原版完整链、提取与验证未运行。
- The two loading checks passed on the indicated test commit. Both replayed the sealed request bodies through the formal pre-send guard and agreed with the separate dispatch-disabled audit. The original loaded and restarted correctly. Its first Main lacked an output cap and received no scripted completion. This excludes stock at the tested window. Approval and summary probes are separate module checks. Stock extraction, verification and longer trajectories remain untested.
- 修订版 seal `4cdbe60752b275229df65c73c3d9f4a47f6a5984b303c59e6b0362d69131473a`，8 次主请求，压缩、提取、验证各 1 次。11/11 显式关闭思考，输出上限 4096。#6 摘要估算峰值 89033，余量 34871。4 条来源一次提交，1 个归档，重启后保留。真实 Host 和 Box 停域后无测试容器、自定义网络或活动锁，原有 4 个保留标记、12 个卷及卷名集合摘要不变，Lima 保持运行。
- The revised build issued eight Main requests and one request each for summary, extraction and verification. All 11 explicitly disabled thinking at 4096. Summary 6 peaked at an estimated 89033 with 34871 remaining. A single commit covered all four sources. The archive and memory survived restart. After shutdown there were no test containers, custom networks or active locks. Four existing markers and twelve retained volumes still matched the recorded name-set digest. Lima stayed running.

- 最终离线回归 62/62，含四条私题模拟驱动、工具 ID、流式进展和静默、旧进展、独立定时器、停续及在途摘要。捕获前台确认时仍在途的同动作工作，先记首帧，仅等待已绑定的流并核同一轮次、会话、boot 和前缀。未知请求、外来动作、代次或前缀变化、异常和中止均拒绝。W4、X01、R08-A/B 的前台确认时没有遗留在途请求，故此分支由模拟驱动覆盖。旧窗慢摘要实测见 H3N，本轮未追加新窗慢摘要整链。递归依赖初查缺本地 Pi 子模块初始化登记，按锁定对象补登后 `verifySources()` 通过。另通过 `npm run check`、Python 语法和 `git diff --check`。
- The final local regression passed 62/62, including four simulated private branches, tool IDs, flowing and silent streams, stale progress, unrelated timer activity, pause and an in-flight summary. The adapter preserves the first frame, waits on the bound work and checks the action, session, boot, generation and prefix. Unknown requests, wrong owners, drift, errors and aborts fail closed. None of the four P4 long runs left pending calls at foreground acknowledgement, so that branch used the simulated driver. The prior H3N slow-summary check used the older window. No additional slow-summary chain ran here. Registering the pinned Pi submodules resolved the initial local recursive source check. Source verification, type checking, Python parsing and diff checks passed.

## 重验边界 / Rechecking the evidence

- 四条回环共用 `2026-12-14T00:00:00.000Z` 语义时间，固定截止 `2099-01-01T00:00:00.000Z`，维护 180 步 / 180000 ms，空闲 30000 ms，退避 100 ms。W、X01、R08 各有独立配对种子，R08 沿用 H3S/H3N 原种子。保留原始 H1 核验材料和未改动的两版镜像。种子、主机路径、原始问答和活动锁只留私域。W 和私题均使用单独冻结的 `native-budget-v1`。四条长链使用 `835fa7b` 的运行时文件。R08 在 `1d15cc2` 运行。双禁复算在默认参数补丁生效前按原指纹执行。默认改变后须另冻新批。
- The four loopbacks used the same semantic time, deadline and bounds above. W, X01 and R08 each had a separate cross-arm seed. R08 reused the H3S/H3N seed. The verified H1 materials and both existing images remained intact. Private seed files, host paths, messages and lock details stay outside the repository. Each long run used a separately frozen revised build with the adapter files at `835fa7b`. R08 ran on `1d15cc2`. Replay with both dispatches disabled checked the frozen files before the default-argument change. New runs require a fresh freeze.
- 本地复验先检查专用 Lima 空闲，在独立非部署检出逐项串行。下面的变量仅为私有只读文件占位。前两项验证固定 Host 和配置，后四项启动脚本端点。回读时设 `BENCHMARK_DISABLE_TARGET=1` 和 `BENCHMARK_DISABLE_JUDGE=1`，用原 seal 核 [H2](../../../../test_case/online/benchmark/measurement/formal/index.ts)、[记忆来源](../../../../test_case/online/benchmark/measurement/formal/prokbot/audit.ts)、[归档和后续调用](../../../../test_case/online/benchmark/measurement/formal/prokbot/observations.ts) 及 [分页](../../../../test_case/offline/benchmark/measurement-formal-prokbot-lima.test.ts)。
- Run the isolated checks serially on an idle dedicated Lima VM in a non-deployment checkout. The variables below stand for privately verified inputs. The first two commands test the pinned Host and settings. The next four use local scripted endpoints. Replay separately with both disable flags above, the original seal and the linked readers for H2, memory sources, archive adoption and paging.

```sh
tests=test_case/offline/benchmark
fixture="$tests/measurement-formal-prokbot-lima.test.ts"
clean_fixture() {
  env -i PATH="$PATH" HOME="$HOME" BENCHMARK_DISABLE_JUDGE=1 "$@"
}
clean_fixture BENCHMARK_PROKBOT_P4_ROUTES=1 node --import tsx --test "$tests/prokbot-variant.test.ts"
clean_fixture BENCHMARK_PROKBOT_P4_LOAD=1 node --import tsx --test "$tests/prokbot-budget-native.test.ts"
clean_fixture BENCHMARK_FORMAL_LIMA_FIXTURE=1 BENCHMARK_FORMAL_LIMA_SEED="$WINDOW_SEED" \
  node --import tsx --test "$fixture"
clean_fixture V3_PRIVATE_PACK="$PACK" BENCHMARK_FORMAL_LIMA_PAGES=1 BENCHMARK_FORMAL_LIMA_SCAN=1 \
  BENCHMARK_FORMAL_LIMA_SEED="$X01_SEED" node --import tsx --test "$fixture"
for branch in A B; do
  clean_fixture V3_PRIVATE_PACK="$PACK" BENCHMARK_FORMAL_LIMA_R08_BRANCH="$branch" \
    BENCHMARK_FORMAL_LIMA_R08_SEED="$R08_SEED" node --import tsx --test "$fixture" || break
done
```
