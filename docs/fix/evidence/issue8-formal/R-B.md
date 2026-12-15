# #8 R-B · 双臂脚本校准 / Scripted pair calibration

[计划与门槛](../../fix_20261214_issue8_formal.md) · [Plan and gates](../../fix_20261214_issue8_formal.en.md) · [索引 / Index](../../README.md) · [H4](H4.md) · [脱敏运行回执 / Sanitized run receipts](R-B.json) · [运行手册](../../../measurement.md) · [Runbook](../../../measurement.en.md)

## 2026-12-14 · 本地交接 / Local handoff

**脚本候选为 100000 的 Secretary 和 ProkBot `native-budget-v1`。** W3 双方都核实了两个来源的自然退出、工具、同域重启与角色上限。原版也通过了压力检查，仍因缺 73/74 个上限而未能核实共同窗。八个独立脚本域合计 222 条投递、619 次请求。W 仍须优先核原版。

**The scripted candidate pairs Secretary with ProkBot `native-budget-v1` at 100000.** W3 verified natural exits for two sources, tools, in-domain restarts and role caps on that pair. Stock also met pressure requirements but omitted 73/74 caps, leaving its shared window unverified. Eight independent scripted runs delivered 222 inputs and made 619 requests. W still checks stock first.

**范围。** `issue8-private-pair-v1` 私题，R-B 非评分准备。原生应用、同域重启和沙箱工具实际运行，模型响应均来自本地脚本。目标及裁判实发 0，评分 0。pi-hermes、LongMemEval 和 dev[0] 延期。无共同窗决定、正式冻结、PR CI 或发布结论。

**Scope.** R-B prepares the private pair with unscored inputs. Native applications, in-domain restarts and sandbox tools ran against local scripted model responses. No provider or judge dispatches and no scoring. Pi-hermes, LongMemEval and dev[0] are deferred. Shared-window selection, the formal freeze, PR CI and publication remain open.

### 来源和准入 / Sources and admission

- `1ae411248b5b775e37fffd2cb234be24d8eaeccf` 同步 gitlink、`sut.v3.lock.json`、v3 源校验器和 F 测试，固定干净 S `c9b6a988172ec8b435a9ca8bdeaea06734b8b112`。v2 保持 `873b66f4b906ff53a62476ff5dd1466649c427f7`。两树的 Pi 都是 `16787ad5b2dc748047f314ca1bfe7708f30f54f3`。本地无硬链接检出，保留规范 origin，核递归提交和清洁。发布依赖前需从规范远端全新递归检出并复核。Node 22.22.0，npm 10.9.4，PG 18.6。依赖锁 SHA-256 `de74c8a2119f2ca93d35bcab1ab5b243b0d80b5e711ad1de2f68e0753f02d0e9`。
- The pin commit above changes the gitlink, lock, source verifier and F test. V2 is unchanged. Both Pi dependencies were checked in clean local clones without hard links and with canonical remotes. A fresh recursive checkout from the canonical remotes is still required before publishing the dependency.
- S 下从三个独立私有封存重算 `test_case/online/issue125/report.ts`，逐份核 closed 和完整报告，再用同目录 `selection.ts` 的 `checkCapacity` 核对 S、窗口及 `matrix` 摘要。100000 有 2 次启动、6 个实际边界、0 缺口。小窗都因容量不足未形成计划摘要，故不另跑小窗长链。三窗七档均作独立预算边界测试。
- At S, replayed three sealed cold fixtures with the Core report reader and checked the matching candidate, window and matrix digest with `checkCapacity`. At 100000, two starts and six observed boundaries had no gaps. Both smaller windows stopped locally before the required summary. No small-window long-chain runs followed. Separate boundary checks covered seven tiers at all three settings.

| 窗 / Window | S cold | 配置 / Matrix SHA-256 | Closed SHA-256 |
| --- | --- | --- | --- |
| 100000 | FIXTURE_ONLY · accepted | `0d163eac87620e74c0c6a1cfe98c15a733455cc92f0e291b2226fc4e3fb698dc` | `cf2779c7ef47f9ed919e113f5eb00918b2d3d0ebb5daf254d82afad7355c1f2c` |
| 64000 | INCOMPLETE · step 2 · 57899 > 48512 | `c327083a7bd3f98e931e0448e4955dae6d4d530e1ff826711befbbd4a381013a` | `36e3a4eaf78e113d2a4e45a6af4b7e56020b45909b6f58d7e429e2ec7578caf7` |
| 32768 | INCOMPLETE · step 0 · 36390 > 18432 | `dea157bd2233009e43b92b5be52d846db652cb10c4187e29ac1007d28abd94ed` | `760bb2c24f219c40a59ab395c7465eecccd56c879fbebc7f116651e84e39f38c` |

### 首错与复测 / First failures and retest

**W1。** `1b478149` 每臂 27/27。S 共 87 次脚本请求、19 周期、4/4 原文退出，未自然触发对齐。原版 ProkBot 69 次中 68 次缺生成上限，7 次压缩可核，两个目标均退出并在重启后缺席。但首次合成仅见 12/14 个来源，第二次 11/11。原生上限 `maxPendingEvidencePerAgent=12`，前 14 条中的第 13、14 条到来时各报一次 dropped，无可逐个归因的完成 ID。独立对照投递文本与提取请求中的裁剪后来源，首次只有第 3–14 条，含首个目标的前两条缺失。仅 1/2 提交可完整归因。保留 `X_SYNTHESIS_INCOMPLETE` 和 `X_REQUEST_UNRESOLVED`。未改产品策略。

**W1.** Each arm verified 27/27 deliveries. S produced 87 requests, 19 cycles, four exits and no alignment call. Stock ProkBot omitted caps on 68/69 requests. Seven compactions were adopted and both targets left before restart and stayed absent. The native queue accepts twelve pending inputs. One drop occurred on each of arrivals 13 and 14 without individual completion IDs. Matching the clipped evidence in the extraction requests against delivered text found only inputs 3–14 and then 15–25. The first target was among the two missing inputs. Only one of two commits was fully attributable. Both blockers remain in the receipt. Product policy stayed unchanged.

**W2。** `48c7e1df` 使用 H4 `e90426d` 的相同 27 条原文。独立任务移到第二段，工具查询移到第二次机会后。上界为 12 和 24，目标为第 1 和 13 条，工具、退出、重启后继续依次为第 25–27 条。每段最多 45 步、45000 ms。S 保留真实等待以观测普通对齐时钟。实测两个机会分别为 43 步 42597 ms 和 6 步 6016 ms。19 个周期分属两段 9 和 10，两个目标退出和重启均为 EXITED。维护原因、部分召回及一次调用来源有嵌套 unavailable，故不宣称全部诊断可用。

**W2.** H4 kept all 27 texts, moved the independent task into the second interval and placed the tool lookup after the second opportunity. The two groups end at 12 and 24 with targets 1 and 13. Deliveries 25–27 cover the tool, the exit check and work after restart. Each opportunity permits 45 steps and 45000 ms. S waited on the real clock for ordinary alignment. The intervals used 43 steps in 42597 ms and 6 in 6016 ms, with 9 and 10 bound cycles. Both targets exited and stayed absent across restart. Nested diagnostic gaps affected maintenance reasons, some recall fields and one call's sources.

W2 两版 ProkBot 各 70 次请求。两个机会各提交了 12/12 个来源，第 1 条在请求 15 仍在、16 首次缺席，第 13 条在 40 仍在、41 首次缺席，均无回流。重启后首个 Main 输入估计分别为 68013、68019，刚越 68000 阈值。第 69 次请求触发第八次压缩，第 70 次同轮续调仍保留第 23–27 条。缺下一轮观察采用，故 7/8 可核，两版整体压力均为 UNRESOLVED。原版还有 69/70 缺上限，修订版上限齐全。

Each W2 ProkBot build made 70 requests. Both opportunities committed 12/12 sources. Input 1 was last present at request 15 and first absent at 16. Input 13 left between requests 40 and 41. Neither returned. First reopened Main estimates were 68013 and 68019 against a 68000 threshold. Request 69 triggered compaction eight. Request 70 continued the same turn, retaining inputs 23–27. Only 7/8 adoptions could be verified. Both builds retained UNRESOLVED pressure. Stock also lacked caps on 69/70 requests. The revision had all caps.

### W3 · `b135fb4ae44588ae5af34f00fc0c22e315bf74fa`

W3 仅在 W2 重启请求后无条件增加两条非评分中性短请求。两臂均用 `issue8-private-window-v3`、同一私有种子、顺序和时点。私有题 E1/E2 的清单摘要通过回归核对。W1/W2 可按原清单复建，不能继续派发。

W3 adds two fixed, unscored independent requests after the original post-restart input. Both arms share the private seed, order and timing. Regression checks preserved E1/E2 manifest digests. W1 and W2 are available for reconstruction only.

**Secretary。** 29/29 投递已验证，两个机会为 43 步 42532 ms、1 步 866 ms，分别绑定 9 和 10 个完整普通周期。两个目标均为 EXITED，重启仍退出，压力 MET。任务登记表查询绑定一条脚本工具调用和独立的宿主效果。五角色均在初档，停止原因为 86 次 stop、3 次 toolUse。未实测重试或自然遗漏修复。部分诊断仍有 W2 同类缺面。

**Secretary.** All 29 deliveries were verified. Two opportunities took 43 steps in 42532 ms and 1 step in 866 ms with 9 and 10 complete ordinary cycles. Both targets exited and stayed absent across restart. Pressure was MET. One scripted task registry lookup matched its independent host effect. All five roles used the initial tier, with 86 stop and 3 toolUse finishes. Retries and natural omission repair were not observed. Some diagnostics had the same nested gaps as W2.

| S 角色 / Role | 次数 / Calls | 请求 = 生效 = wire 上限 / Cap | Core 估算峰值 / Peak estimate | 估算最小余量 / Min left | 脚本输入峰值 / Script peak | 脚本最小余量 / Script min left |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Main | 32 | 8192 | 54520 | 28192 | 16657 | 66055 |
| Task | 1 | 4096 | 11346 | 75462 | 2539 | 84269 |
| Summary | 36 | 8192 | 31503 | 55305 | 13723 | 73085 |
| Extraction | 19 | 4096 | 18298 | 72606 | 10395 | 80509 |
| Alignment | 1 | 4096 | 15781 | 75123 | 4932 | 85972 |

实测 S 配置为目录 1000000 / 384000，部署与输入 100000，安全 5000，Main、Task 工具各 4096，其余 0。Main World 剩余 5793 已含于估值，不二扣。策略 `request-local-tokenizer-v3`，实际 89 次均为 `utf8_bytes_upper_estimate_v1`，其中 87 次 `conservative_fallback`（无可信前缀基线），另 2 次 Main 为 `usage_derived_estimate`。旧 `local_tokenizer_envelope_v2` 不可代入。服务商 usage 未测，脚本另按 `scripted-cl100k-chunk1024` 核对。两种余量分别用可用输入减对应估算。摘要、对齐上限 16384、8192。业务上限为空，无缩减，数值推理额度不支持。对齐 disabled 且无 effort，其余 enabled / low。所有请求为流式并开启 include_usage。

The observed catalog limits were 1000000 / 384000 with a 100000 deployment and input limit, 5000 safety and 4096 tool allowance for Main and Task only. The Main estimate already includes 5793 remaining World tokens. All 89 calls under policy `request-local-tokenizer-v3` used `utf8_bytes_upper_estimate_v1`. There were 87 conservative fallbacks without a trusted prefix baseline and two usage-derived Main estimates. Never substitute `local_tokenizer_envelope_v2`. The script used its own cl100k counter. Provider usage is untested. Each headroom column subtracts its respective estimate from usable input. Summary and alignment ceilings are 16384 and 8192. There was no business cap or reduction. Numeric reasoning allowance was unsupported. Alignment had thinking disabled and omitted effort. The other roles used enabled / low. All requests streamed and requested usage.

**ProkBot 构建。** 沿 [X1](../issue125-calibration/X1.md) 的本机许可、独立清单、Host 镜像和专用无挂载 Lima。两版 Box 相同，SHA-256 `73c04dc8722de013fb2ad99366171e3a4c7379f1253d127348a5047d13f0ed41`。Host、清单与运行指纹逐域见回执。修订版加载文件摘要 `2688ef0bc7f482cdd93f8fb3577fdf00c1e4e726a9f7316534bd1ef557d95a7e`。仅本地使用，不分发受限材料。

**ProkBot builds.** Used the locally licensed [X1](../issue125-calibration/X1.md) installation, separate manifests and Host images in a dedicated mount-free Lima guest. Both used the Box digest above. Run receipts identify each Host, manifest and runtime fingerprint. The revision's loaded-file digest is listed above. Restricted assets remain private.

两版均核启动与恢复生效路由、阈值 68000、进程更换、同设备与会话前缀保留。原生回环传输的内部 providerId 为 `deepseek`，单一路由、无回退和自适应分类，两臂请求 `deepseek-v4.1-flash`。本轮按 #125 的测试映射让 S 的对齐可关闭思考。未接 OpenCode Go 端点，实际服务版本 UNKNOWN。修订版在原生 work 路由明设 4096。审批独立 16000，非流式，其他均流式且请求 usage，思考均为 enabled / low。脚本按完整请求扣 4096 或 16000，额外工具和安全预留均为零。原版的数值余量是条件估算，缺失的 wire 上限始终 UNKNOWN。

Both builds verified boot and restart route settings, a 68000 summary threshold, process replacement, stable device identity and retained transcript prefix. The native loopback route uses internal providerId `deepseek`, one work profile, no fallbacks or adaptive classifier. Both arms requested `deepseek-v4.1-flash`. The #125 test mapping lets S disable thinking for alignment. No OpenCode Go endpoint was contacted. Served version remains UNKNOWN. The revision sets 4096 on its native work route. Independent approval requests use 16000 without streaming. All other ProkBot requests stream with usage enabled. Thinking is enabled / low. The script deducts 4096 or 16000 from the deployment window alongside the complete request with zero extra tool and safety reserves. Positive stock estimates remain conditional because missing wire caps stay UNKNOWN.

两版各 29/29 投递、74 次请求，工具及重启均核实。两段分别为 12/12 来源，两个 COMMITTED 的结果首次见于请求 30 和 71。8/8 压缩采用，含请求 69 触发的压缩在请求 71 被 Main 采用。原版第 70 至 71 次脚本输入由 68162 降至 48178，第 23–26 条退出。两个目标自然退出且重启后仍缺席。ProkBot 按原生观察器计压力 MET。通用生命周期字段保留 UNADAPTED 和四个 UNRESOLVED，原件回读及正确使用均未测。原版 73/74 缺上限，INCOMPLETE。修订版上限齐全，脚本可行。

Both builds verified 29/29 deliveries, 74 requests, the tool and restart. Both 12/12 source groups committed. Their results first appeared at requests 30 and 71. All eight compactions were adopted, including request 69 at Main 71. On stock, estimated input fell from 68162 to 48178 between requests 70 and 71 as inputs 23–26 left. Both targets exited naturally and remained absent after restart. The native ProkBot observer reported MET pressure. Generic lifecycle fields remain UNADAPTED with four UNRESOLVED points. Original reads and correct use were not tested. Stock remains INCOMPLETE with 73/74 missing caps. The revision verified all caps under scripted conditions.

| ProkBot | 次数 / Calls | 原版峰值 / Stock peak | 原版最小余量 / Min left | 修订版峰值 / Revised peak | 修订版最小余量 / Min left |
| --- | ---: | ---: | ---: | ---: | ---: |
| main | 61 | 76717 | 19187 | 76702 | 19202 |
| summary | 8 | 76756 | 19148 | 76741 | 19163 |
| extraction | 2 | 48515 | 47389 | 48524 | 47380 |
| verification | 2 | 48287 | 47617 | 48295 | 47609 |
| approval | 1 | 16332 | 67668 | 16332 | 67668 |

### 校验与保留 / Verification and retained issues

- 首次从 benchmark 目录运行 Core 只读复算因相对夹具路径报 ENOENT。改从 S 根目录读相同封存后通过。小窗失败报告无 starts 等完整字段，按 INCOMPLETE 分支核验。`env -i` 初次未提供 HOME，Lima 清单命令被拒绝。补齐宿主 HOME 后只使用独立来宾。首次导出脚本遇到结构化 INCOMPLETE 的非零状态停下，单独执行 report 完成复算。
- First Core replay used the benchmark working directory and missed a relative fixture. Replaying from S fixed the path. Incomplete small-window reports lack full-run fields such as starts. The initial sanitized Lima shell lacked HOME. Supplying the host HOME restored the dedicated guest command. A structured INCOMPLETE exit initially halted the local export helper. Continued with an independent report.
- W2 的旧 dev 反例误留版本号，测试 4/5。去掉多余字段，保留旧拒绝断言。W3 首轮 14/18，因临时 HOME 位于本检出内触发四次部署保护拒绝。改用正常 HOME 的清空环境，未改门禁。类型检查、排程和双臂脚本测试 18/18 通过。H2 的模拟台账在第 14 步停、续至 34 步，没有供应商连接。H1 和 G 另核受保护私包。
- A legacy dev negative fixture still carried the W2 version, initially passing 4/5. Removed that extra field and retained the original rejection check. W3 first passed 14/18. A temporary HOME inside the checkout triggered four deployment guard refusals. A clean environment with the ordinary HOME passed the unchanged guard. Type checking and all 18 schedule and pair tests passed. The simulated H2 journal paused at action 14 and resumed through 34 without a provider connection. H1 and G tested the protected pack separately.
- W3 在目标、裁判均禁用时逐份复算 W1/W2 全部五个封存，摘要和输出逐字节一致。每域先核预检、导出、复算结果及原始与导出报告字节。对脚本请求再按内容摘要关联原始 wire 与接收记录，核角色、流式用量选项、生成上限、记账来源及重启前后生效设置。三个独立 PG 域均核 `pg_ctl status` 返回 3。
- With target and judge disabled, W3 replayed all five W1/W2 bundles byte-identically. For each run checked preflight, export and offline output and compared the original and exported report bytes. Independently joined raw requests to receipts by digest for roles, streaming usage flags, output caps, accounting sources and effective settings around restart. All three independent PG domains returned 3 from `pg_ctl status`.
- W3 在 `b135fb4` 跑 F、G、H1、H4 与配对回归，36/36 通过，无跳过，TAP SHA-256 `0347cbd5f96a0011ebce1285c7ab05140b54cb79a12ded6f3e947cf67d6ae9e7`。私有原始日志留存。专用 Lima 的容器、网络、卷、活动锁及保留标记各 0，再将运行中的来宾交 H3N 继续独立验证和恢复停机。
- At W3, all 36 F, G, H1, H4 and pair regression tests passed without skips. The private TAP digest is shown above. Both runtime inventories reported zero containers, networks, volumes, active locks and retained markers before H3N took over the running guest for separate tests and shutdown.

### 复算和复现 / Replay and reproduction

[回执](R-B.json) 按原顺序记录每域运行编号、实际提交、来源摘要、材料、机会、冻结、封存、角色与窗口，`sha256` 是离线复算的清单锚，`reportSha256` 是报告摘要。`elapsed` 以毫秒计。先核各自提交与锁。相同的 `pairSeed` 是私有小写 64 位十六进制随机值。重算用各自封存。新测用全新域和配置，套用下列命令。每份配置只有一臂，原版省略 `prokbotVariant`，修订版须另列 `native-budget-v1`。保留结构化 INCOMPLETE 及其非零退出码，仍独立导出和复算。

[Receipts](R-B.json) list each run in order with its own revision, source digest, material, opportunities, freeze, seal, roles and window. Use `sha256` as the offline manifest anchor and `reportSha256` for the report. Elapsed values are milliseconds. Verify each checkout and lock first. Replay each original sealed bundle separately. For a new test use fresh domains with one config per arm. Share a new private 32-byte random seed in lowercase hex across arms. Omit `prokbotVariant` for stock and specify `native-budget-v1` separately for the revision. Preserve structured INCOMPLETE output and its nonzero exit code before continuing with export and offline verification.

```json
{
  "schema": "measurement-v3-preflight-1",
  "transport": "scripted",
  "runtime": "pinned-local",
  "windowVersion": "issue8-private-window-v3",
  "pairSeed": "<private-64-hex>",
  "semanticTime": "2026-12-14T11:00:00.000Z",
  "deadline": "2030-01-01T00:00:00.000Z",
  "samples": [
    { "arm": "secretary", "scenario": "pair", "window": 100000, "maxSteps": 45, "maxDurationMs": 45000 }
  ]
}
```

```sh
BENCHMARK_DISABLE_JUDGE=1 npm run benchmark -- measure-v3 preflight --config "$CONFIG"
npm run benchmark -- measure-v3 status --run "$RUN"
npm run benchmark -- measure-v3 export --run "$RUN" --out "$BUNDLE"
BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1 \
  npm run benchmark -- measure-v3 report --bundle "$BUNDLE" --sha256 "$SHA"
```

### W 准入条件 / W entry conditions

R-B 仅提供脚本候选。W 先核独立实发提交、隔离、逐发控制、停续封存、许可和实际生效构建。用非评分新域，按 100000、64000、32768 逐窗给出原版共同可行性或排除理由与证据。原版缺 cap 不能按脚本预留量认定通过。仅在原版均无法核实时，按 Master 已授权的条件另冻 100000 修订版，双臂重新验证，单列差异。不得混批、混版或按成绩切换。

W requires its own committed live runner, isolation, per-send controls, stop/resume and seal tests, licensing and loaded-build checks. In fresh unscored domains evaluate stock in 100000, 64000, 32768 order, documenting evidence for each exclusion. A scripted reserve cannot establish a missing stock cap. Only when no stock window is verifiable may W use the separately authorized revision at 100000. Freeze it separately and verify both arms anew. Keep variants separate and independent of scores.

另核 OpenCode Go 凭据和账务委托、端点、返回身份与版本、无回退、逐角色请求方法和实际 usage、工具与自然压力、两段来源、原件退出、跨进程恢复及后续采用。按 S 下 `test_case/online/issue125/selection.ts` 绑定用途 W、private、批号、S、实发提交、配置、窗与版本、服务版本、材料、机会、决策、两份不同证据、原版排除表和 cold 封存。W 通过再在同 S 执行 R-Core 九项实测，F 复核后另冻。未测身份、重试或正确使用分别记 UNKNOWN 或 NOT_TESTED。

Verify the delegated OpenCode Go account and billing, endpoint, returned identity and version, no fallback, request counts and actual usage by role, tools, both intervals, natural exits, process recovery and subsequent adoption. Follow Core's `selection.ts` for the private W run, S and live runner commits, matrix, window and build, served version, material, opportunities, decision, two distinct arm digests, ordered stock exclusions and sealed cold slot. Only then can R-Core run its nine live checks at S. F must revalidate before the formal freeze. Missing identity, retries or correct use remain UNKNOWN or NOT_TESTED.
