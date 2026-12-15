# #8 · 双臂选窗核算 / Pair capacity

[计划](../../fix_20261214_issue8_formal.md) · [Plan](../../fix_20261214_issue8_formal.en.md) · [索引 / Index](../../README.md) · [H1](H1.md) · [H4](H4.md) · [R-B](R-B.md) · [清单 / Sizing](../../../../scripts/issue8-capacity.ts) · [回放 / Replay](../../../../scripts/issue8-traces.ts) · [测试 / Tests](../../../../test_case/offline/benchmark/measurement-formal-capacity.test.ts)

2026-12-14 · `issue8-private-pair-v1` · `capacity-v1` · benchmark base `6b52679` · S `c9b6a98` · Node 22.22.0

## W02 实发追加 / W02 live addendum

**当前没有已验证的共同窗。** Secretary 的 100,000 窗在第 9 步触发 `CAPACITY_BLOCKED`。完成 8/34 步，第 8 条投递已进 Core，第 9 步状态 UNKNOWN。封存 INCOMPLETE，未续跑。下方 100,000 建议仅代表之前的脚本候选。W02 没有 ProkBot 实发对照，不能放行 W 或 F。

**No common window is verified.** At 100,000 Secretary hit `CAPACITY_BLOCKED` on action 9. Eight of 34 actions completed. Core received delivery 8, leaving action 9 UNKNOWN. The seal remains INCOMPLETE. The earlier recommendation below is scoped to scripted trials. W02 contains no paired live ProkBot run. Neither W nor F is cleared.

| W02 已发请求 / Sent | 调用 / Calls | 实际 prompt 峰 / Peak | Core 含预留峰 / Peak with reserves | 序号 / Seq |
| --- | ---: | ---: | ---: | ---: |
| Main | 14 | 28855 | 91020 | 29 |
| 摘要 / Summary | 11 | 13712 | 49886 | 12 |
| 提取 / Extraction | 4 | 8353 | 25261 | 25 |
| 对齐 / Alignment | 1 | 5344 | 27406 | 30 |
| Task | 0 | — | — | — |

30/30 次实发按服务回执和 Core 对账，累计输入 286,517（缓存 126,208），输出 37,177（推理 28,693）。Core 23 次字节回退、7 次基于既有 usage 估算。表内两列独立取峰，序号指 Core 峰。#29 占 67,683 请求字节，实际输入 28,855，输出 8,192 全为推理，结束原因 length。实耗峰 37,047。以实际输入另加输出上限、工具与安全额得 46,143。Core 估算 73,732 加相同预留得 91,020，余 8,980，已超过脚本 S 78,962 和修订 P 80,873。#29 没有历史工具结果或新工具调用。#30 为对齐。

All 30 service receipts match Core. Cumulative input was 286,517 including 126,208 cached. Output was 37,177 including 28,693 reasoning. Core used byte fallback 23 times and prior usage seven times. Columns peak independently. Seq identifies the Core peak. Main #29 carried 67,683 request bytes. Its 28,855 prompt and 8,192 reasoning-only output peaked at 37,047 consumed tokens and ended on length. Prompt plus cap, tools and safety reached 46,143. Core's 73,732 estimate with those reserves reached 91,020, leaving 8,980. This exceeds the scripted S and revised P peaks of 78,962 and 80,873. No historical tool result or fresh tool call occurred on #29. Alignment followed on #30.

### 未发请求与滚动 / Unsent request and rolling context

- 事务 420 预检 `sent=false`。Core 的 8 条消息含工具声明、两组历史、记忆头、本轮上下文和新输入。模型与消息 JSON 98,332 B，加 256、8 × 32、剩余 World 5,793，得保守估算 104,637。扣输出 8,192、工具 4,096、安全 5,000 后可用 82,712，超 21,925。按原安全额需 121,925。此请求无最终 wire 或服务用量。仅作敏感性检查，去掉整条 #29 回复仍估 89,236，超 6,524。
- Transaction 420 has `sent=false`. Eight messages include tool declarations, two prior exchanges, memory header, turn context and new input. Model and messages occupy 98,332 JSON bytes. Adding 256, 8 × 32 and 5,793 unused World once gives 104,637 estimated input. The 8,192 output, 4,096 tools and 5,000 safety leave 82,712 usable, a deficit of 21,925. Fixed reserves imply 121,925. There is no final wire or provider usage for this request. Even hypothetically excluding the entire #29 reply leaves 89,236, still 6,524 over.
- 固定该次预检内容，解 `W ≥ 104637 + 8192 + 4096 + max(2048, ceil(W/20))` 得 **123,079**，减一即少一。128,000 余 4,675，但 Main 正常 / 强制门槛从 49,628 / 66,170 变为 65,588 / 87,450。原事务 271、342 的 56,004、57,641 将低于正常门槛，392 的 74,440 仅到正常档。实际历史、采用时点、后续估算都可能改变。不能据此断言 128,000 能完成整场。
- Holding this preflight fixed, the inequality above gives **123,079**. One less misses by one. A hypothetical 128,000 leaves 4,675 but raises Main normal / forced thresholds from 49,628 / 66,170 to 65,588 / 87,450. The recorded 56,004 and 57,641 at transactions 271 and 342 would fall below normal, and 74,440 at 392 would reach only normal. History, adoption times and later estimates can all change. A full run at 128,000 remains unverified.

事务 99、182、264、335 已压缩，四周期覆盖至 48、102、153、179。#28 摘要缺 `unfulfilled_commitments` 和 `task_refs`，事务 385 校验失败，386 停在 179，目标 209。392、419 虽判强制压力，仍早于到期重试。13:09:20 UTC 阻断，重试计划为 13:12:48 UTC。压力检查本身不产生可替代的摘要。此处首要调查对象是 Core 的摘要校验失败后维护和保守预算，未证实服务商超窗或工具续调泄漏。

Compactions at transactions 99, 182, 264 and 335 covered boundaries 48, 102, 153 and 179. Summary #28 lacked the two fields above. Validation failed at 385 and maintenance stalled at 386, still at 179 with target 209. Forced decisions 392 and 419 preceded retry eligibility. The block occurred at 13:09:20 UTC with retry due at 13:12:48 UTC. Pressure alone cannot publish a replacement. Investigate Core maintenance after validation failure and its conservative budget. Neither a provider overflow nor a tool continuation leak was established.

**恢复与资格。** S 的 `memory-summary.ts` 和 `memory-maintenance.ts` 允许正常 pump 在待修摘要到期后自动维护，先处理冻结前缀，若成功推进可再追一次已完成边界。仅裁剪可退出历史，完整待处理请求重验通过方能解除容量阻断。W 驱动关闭后台 pump，首见阻断即停。本次未验证恢复，禁止手动压缩、补轮、改时或恢复原封存。若另测原生恢复，应另冻同窗、双方等量有界机会并保留首错。P3 三档均小于固定预检下限。原版 P 仍缺 cap，修订版只载入 100,000 / 68,000。任何扩档须先核授权和生效配置，重做受影响的 Core 和两方 W，再验 F。未改产品和机会。

**Recovery and eligibility.** Ordinary Core pumping may retry the frozen prefix when due, then cover the completed boundary once more if the first pass advances. Only eligible history can exit. The full pending request must pass revalidation before unblocking. W disables background pumping and stops on first observed block. Recovery remains untested. Preserve the original seal without manual compaction, extra turns, clock changes or resumption. A separate natural-recovery probe would need a fresh freeze with the same window and equal bounded opportunity on both arms. All three P3 tiers are below the fixed preflight floor. Stock caps remain unverified. The revision loads only 100,000 / 68,000. Any expansion requires authorization, effective configuration checks and new affected Core and paired W trials before F. No product or opportunity changed.

### W02 离线复算 / Offline replay

在下述私有 ROOT 放原名 S 封存目录，`live02/` 仅存对应停机 Core 的 `journal.jsonl`、`objects/` 和同批 `replay-1.json`、`stop-check.json` 副本（后两者去批次前缀）。封存水位绑定 422 条日志全链，每个引用对象核 SHA-256。独立于 G 和脚本夹具。仅作容量诊断。

Under the private ROOT below, use the S seal directory by original name. In `live02/` place copies of the stopped Core journal and objects and the two corresponding operator reports named above, removing their batch prefix. The sealed watermark binds all 422 transactions. Every object read is hash checked. This diagnostic requires no G or scripted fixture.

```sh
umask 077
export ISSUE8_W02_ROOT="$PWD/.local/benchmark" BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1
node --import tsx scripts/issue8-capacity.ts "$ISSUE8_W02_ROOT" --w02 > "$ISSUE8_W02_ROOT/capacity-w02.json"
shasum -a 256 "$ISSUE8_W02_ROOT/capacity-w02.json"
```

- S seal `c7ececcee1c7c7b2f437ae70f600c846f415582ee7b6e8c5ca8eeaf04dbef8e5`
- Freeze `533a7943d7eb603b8c617a0de6bc0694be50d196dbc90ee652ef13af0d23cefa`
- Journal `b7a6b5393ec6a47dccca163754873e02f4de782299c150623f0f708b4add88f7`
- 私有复算 / Private output SHA-256 `4578c970d49e1dd10dcc27cea9ad3e2c37025027e91a4b6520b7a77cf1b6f8a9`

类型检查通过，含 G 与 W02 的容量测试 8/8 通过，两次 W02 输出一致。原 2,265 条脚本复算输出逐字节不变。Type check and all eight sizing tests passed with G and W02. Both W02 replays matched. The 2,265-call scripted replay remained byte-identical.

## 前期脚本候选 / Earlier scripted candidate

**优先复验 100,000。** 现有请求中 Secretary 最高需 78,962，修订版 ProkBot 最高需 80,873，交集内仅此一档。原版 W3 缺 73/74 个 wire 上限。仍按 P3 在 W 优先核原版，再按授权另冻修订版。最长 R08-B 已核双方同输入。两臂 102 次投递各自最高需 72,571 / 79,745，均低于 W3 观测上界。未改产品、窗口或资格。两臂真实服务、W 放行、F、E1/E2 实发和评分均 NOT_TESTED。pi-hermes 和 LongMemEval 后移。

**Recheck 100,000 first.** The observed Secretary peak including reserves is 78,962 and revised ProkBot needs 80,873. Only one common setting fits. Stock W3 lacks 73/74 wire caps. Follow P3 in W, checking stock first and freezing the revision separately if required. The two R08-B traces match on inputs. Their 102 deliveries per arm peak at 72,571 and 79,745, both below the W3 upper observation. Product and formal settings are unchanged. Provider usage, W admission, F, live E1/E2 and grading are NOT_TESTED. Pi-hermes and LongMemEval remain deferred.

## 分母与负载 / Coverage and load

- H1 私有副本 74 文件，审计和 H4 三张清单完整摘要匹配。W3 2 域 / 58 投递，E1 12 / 504 / 56 观察，E2 216 / 4,854 / 810。逐臂次按投递次序统计原文和路由后字节及逐条 cl100k 估算。静态统计完整，正式执行 0/216。H4 固定夹具种子与 H3 实测种子分列。
- All 74 local H1 files and the full audit and three H4 manifest digests matched. W3 has 2 runs and 58 deliveries. E1 has 12 runs, 504 deliveries and 56 observations. E2 has 216 runs, 4,854 deliveries and 810 observations. All scheduled runs were inspected, 0/216 executed formally. Static cl100k sums count each delivery once. H3 has separate seeds and native call histories.

| H4 两臂同值 / Both arms | 投递 / Deliveries | 原文 B / Raw | 路由 B / Routed | 路由累计 / Routed cl100k | 等待前投递 / Before waits |
| --- | ---: | ---: | ---: | ---: | --- |
| R08-B · E1/E2 最长 / longest | 102 | 245325 | 245945 | 153897 | 53 + 38 before waits |
| R08-A | 94 | 244708 | 245328 | 153673 | 53 + 38 before waits |
| W3 | 29 | 222122 | 222122 | 144048 | 12 + 12 before waits |

H3 两臂同种 A 实测正文 244709 B、路由后 245329 B，同种 B 为 245326 / 245946 B，路由累计 153896。H3 两版 W3 分别核算，两臂种子不同。R08-A/B 单次原文最多 14,490 B。无额外工单的 R07L-B 有 79 次投递、24,155 B。R03-D 有三份资源，写后超时绑定只在 R03-B/C，未重注。R04-C 与 R08-A/B 重启。X01-A/B/C/D 的相同只读资源按需分页，见下。其余分支动态路径未穷举。

H3 paired A measured 244709 raw and 245329 routed bytes. Paired B measured 245326 / 245946, with a routed cl100k sum of 153896. Both versions of H3 W3 use different seeds per arm and are separate. Largest single R08-A/B delivery was 14,490 bytes. R07L-B has 79 deliveries and 24,155 bytes without added jobs. R03-D exposes three resources. Only R03-B/C bind write timeouts, with no reinjection. R04-C and R08-A/B restart. X01-A/B/C/D share an on-demand resource. Dynamic paths on the remaining branches are untested.

## 逐请求 / Per request

表中累计是脚本 prompt 调用总量，峰值取各请求独立驻留，均含缓存。S 输入采用 Core 估算，P 采用原生请求 JSON 的 cl100k 分块估算。需求逐请求取估算和模拟 prompt 较大者，加该次输出、工具和安全预留后再取最大。数字只用于脚本容量。S 每组峰值在 Main，P 在摘要。† 缺 cap 时仅按预期 4096 试算，不能证明可用。

Cumulative prompt includes every scripted call. Peak input uses the Core estimate for S and chunked cl100k on the native request JSON for P. For each request take the larger of that estimate and inclusive mock prompt, then add output, tools and safety once. Take the maximum across calls. S peaks on Main, P on summary. † Missing caps make 4096 conditional. No provider token counts are inferred.

| 运行 / Run | 调用 / Calls | 累计 / Cumulative | 模拟峰 / Mock max | 输入峰 / Input max | 首个需求峰序号 / First peak | 含预留 / Need | 余量 / Left |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| R-B s1 | 87 | 831321 | 16909 | 54849 | 74 | 72137 | 27863 |
| p1 † | 69 | 4371922 | 76976 | 76976 | 22 | 81072 | 18928 |
| s2 | 86 | 822508 | 16664 | 54520 | 70 | 71808 | 28192 |
| p2 † | 70 | 4561401 | 76742 | 76742 | 39 | 80838 | 19162 |
| p3 | 70 | 4561837 | 76748 | 76748 | 39 | 80844 | 19156 |
| s3 | 89 | 839673 | 16657 | 54520 | 71 | 71808 | 28192 |
| p4 † | 74 | 4755754 | 76756 | 76756 | 39 | 80852 | 19148 |
| p5 | 74 | 4754838 | 76741 | 76741 | 39 | 80837 | 19163 |
| #125 cold | 28 | 380615 | 27813 | 61674 | 19 | 78962 | 21038 |
| H3 S-W3 | 91 | 850737 | 16820 | 55203 | 72 | 72491 | 27509 |
| S-R08-A-old | 183 | 1511231 | 16801 | 55044 | 169 | 72332 | 27668 |
| S-R08-A | 182 | 1513105 | 16936 | 55283 | 168 | 72571 | 27429 |
| S-R08-B | 197 | 1606296 | 16924 | 55283 | 169 | 72571 | 27429 |
| S-X01-A | 24 | 168093 | 12832 | 41077 | 11 | 58365 | 41635 |
| S-X01-A-v2 | 125 | 1471643 | 28672 | 41309 | 11 | 58597 | 41403 |
| S-X01-A-prefix · INCOMPLETE | 34 | 360989 | 28389 | 41077 | 11 | 58365 | 41635 |
| P-W3 | 74 | 4719811 | 76777 | 76777 | 39 | 80873 | 19127 |
| P-R08-A | 201 | 11880073 | 75675 | 75675 | 182 | 79771 | 20229 |
| P-R08-B | 217 | 12821705 | 75649 | 75649 | 182 | 79745 | 20255 |
| S-W3-v2 | 91 | 853142 | 16873 | 55435 | 72 | 72723 | 27277 |
| P-W3-v2 | 74 | 4720002 | 76773 | 76773 | 39 | 80869 | 19131 |
| S-X01-A-v2b | 125 | 1473439 | 28664 | 41309 | 11 | 58597 | 41403 |

**R08-B · 分页 v1 / Paging v1** · inputs `576033c932de191988429ef22d5fd30d82746f4b557a061aa97fbd5a1902669d` · P freeze `62792462599bbb612fe82226c29454598fbb1687a5a87742acef31f7ebf7c08c`

P-B 累计 12,821,705。动作 89 摘要 #182 后，同轮 Main #183 仍需 79,698。#184 首次采用降至 70,277。#198 重启后首调 61,566。两段各只保留 12 条待合成来源，分别缺 41 和 26 条。R08 的容量证据限分页 v1。v2 W3 单独核验，P #39 需 80,869，S #72 需 72,723。两臂请求均未达到 100k，未作同条件配对评分。S-X01-A-v2b 另域验证了时点，机制快照只到第 20 页，全程读满 50 页。

P-B totals 12,821,705. After summary #182 on step 89 the same-turn Main #183 still needs 79,698. First adoption #184 falls to 70,277. Reopened #198 needs 61,566. Only twelve pending sources per interval reached synthesis, missing 41 and 26 respectively. R08 capacity evidence covers paging v1. Independent v2 W3 traces need 80,869 on P #39 and 72,723 on S #72. They are unscored and not matched pairs. The separate S-X01-A-v2b observed 20 pages by the mechanism snapshot and 50 over the whole run.

- S 1342 次均为 `utf8_bytes_upper_estimate_v1`，1206 次保守回退、136 次用此前模拟 usage。按 Core `budget.ts` 重算最终 JSON 字节 +256，前缀命中则取上次 prompt 加新增数组字节 +256 和每条 32。未用 World 只加入一次。#125 cold 按已绑定报告复算余量，无额外原始 wire 回放。100k Main/Task 预留工具 4096，其余 0，安全 5000。角色按 Main / Task / 摘要 / 提取 / 对齐，实际首档 8192 / 4096 / 8192 / 4096 / 4096，对齐 off，其他 low，推理不另扣。含预留峰值 78962 / 24558 / 51371 / 31864 / 31620。固定输入改末档摘要 16384、对齐 8192，峰值 59563、35716，仅试算。
- All 1,342 S calls use the byte fallback policy, 1,206 conservative and 136 using previous mock usage. Replay counts final JSON bytes +256 or the prior prompt plus the new tail array bytes +256 and 32 per added message, then unused World once. Cold uses pinned report budgets only. Main and Task reserve 4096 for tools, others zero. Safety is 5000. In Main / Task / summary / extraction / alignment order the initial caps are 8192 / 4096 / 8192 / 4096 / 4096. Reasoning is off on alignment, low otherwise and included in output. Peaks are 78962 / 24558 / 51371 / 31864 / 31620. Same-input summary and alignment retries would need 59563 and 35716. Neither retry was observed.
- P 原版缺 210/213 个 cap。修订版 710 次全部匹配，工具随 JSON 计入，无额外工具或安全预留。主 / 摘要 / 合成 / 验证 / 审批峰值 80832 / 80873 / 52955 / 52728 / 32337，审批 cap 16000，其余 4096。
- Stock P omitted 210/213 caps. All 710 revised calls matched. Tool contents are in JSON with no extra tool or safety reserve. Main / summary / synthesis / verification / approval peaks are 80832 / 80873 / 52955 / 52728 / 32337. Approval reserves 16000 and all others 4096.

## 压缩、恢复与支持档位 / Rolling, recovery and support

- S 的 30/60/80% 对可用输入计算。100k Main 可用 82712，目标 ≤24813，正常 ≥49628，强制 ≥66170。按 `main-loop.ts`、`context-projection.ts`，重放工具结果时正常档不改冻结请求。只有已提交记忆覆盖的完成前缀可裁，保留锚点、本轮及工具组，目标不保证达到。阈值是组装期检查，最终 wire 另核。S-B 35 完整周期，#182 重启后需 57434；两段只证 37/53、32/38，压力未决。
- S checks 30/60/80% of usable input. Main at 100k has 82712 usable, a target ≤24813, normal ≥49628 and forced ≥66170. Replaying a tool result skips normal-band rewriting. Compaction requires committed coverage and preserves anchors, active turns and tool pairs. The target may be missed. Assembly and final wire differ. S-B has 35 cycles and needs 57434 after restart at #182. Only 37/53 and 32/38 sources are bound, leaving pressure unresolved.
- P 在 68000 触发后仍按实际请求计数。H3 W3 #39 摘要需 80873，#40 同轮续调需 80832，#41 才采用，需 70304。8/8 压缩各留 1 来源、windowTail=3，重启首次 #69 需 52268。R-B W2 末次 #69 缺采用，W3 到 #71 才可见。P-A/B 分别 9/9 采用，待处理队列仅 12，两个来源段未证齐全，不能以容量通过替代机制。
- P crosses 68000 before relief. In H3 W3 summary #39 needs 80873, same-turn Main #40 still needs 80832, first adoption #41 needs 70304. All eight archives retain one source and windowTail=3. Reopened #69 needs 52268. R-B W2 lacks final adoption after #69, visible at #71 in W3. P-A and B each adopt 9/9 but a twelve-source pending queue leaves both intervals unresolved.
- S 安全额为 max(2048, ceil(W/20))。令 x 为安全前需求，固定请求最小窗 max(x+2048, ceil(20x/19))。S cold 为 77855，P 修订版为 80873。64000 和 32768 已在 cold 第 2、0 步本地阻断，57899 > 48512、36390 > 18432。对应原版 P 阈值 51000、24000，修订版不支持。小窗并未实发或重跑长链。
- S safety is max(2048, ceil(W/20)). For pre-safety load x the fixed-request floor is max(x+2048, ceil(20x/19)). This yields 77855 for S cold and 80873 for revised P. Local cold failures at 64000 and 32768 were 57899 > 48512 at step 2 and 36390 > 18432 at step 0. Stock thresholds are 51000 and 24000, revision unsupported. No small-window long-chain or live runs.

## X01 与重验 / X01 and revalidation

**正常读取。** 10 个问题查进度、时点、对照和缺失，机制另核一次宿主读取。快照共 210786 B、101286 个 Unicode 码点，每页 2048。相关记录分布在第 1、3、16–17、40、46–48 页等处。需沿游标前进，原题未要求同轮读完。S v1 首次只见 2/50 页。改试五轮各十页，#22 收到第十页，#32 摘要仍见游标，#34 下一轮 Main 缺失，封存 INCOMPLETE。S v2 由模型逐轮 list 取续读位置，五轮各十页，50/50 已见。最大 wire 86857 B 不等于 token 数。见页不证使用正确、跨轮记住、完整维护或真实服务可用。

**Normal reads.** Ten questions concern progress, timing, comparisons and missing evidence. The access check counts a host read separately. Records occur on pages including 1, 3, 16–17, 40 and 46–48 of one 210786-byte snapshot, 101286 Unicode code points in 2048-point pages. Cursors are sequential. No item mandates a single turn. S v1 initially witnessed 2/50 pages. A ten-page attempt saw the cursor at #22 and summary #32 but lost it on the next Main #34. That prefix is INCOMPLETE. S v2 used list on each of five scheduled turns and reached all 50 pages at ten per turn. The largest wire was 86857 bytes. This does not demonstrate correct use, retention, complete maintenance or live fit.

**边界试算。** 保持 S v1 首轮前缀，沿 #13 首页与 #19 次页格式合成同轮续调。保留整个工具组，游标与调用号等宽替代。可信模拟 usage 下第 33 页首越 100k，第 49 页估 117409，动态安全额下需 136524。若始终无基线，第 9 页首越，第 50 页估 287872，需 315958。实际十页 #22 有基线，只估 37503。S 桥直接追加结果，Pi 循环未见可排除此路径的固定轮次上限；P 原生续调上限和这种读法均未测。不得用假想路径作放行门槛。

**Sensitivity only.** Keep the S v1 first-turn prefix and reuse the observed #13 and #19 message shapes with synthetic cursor and call IDs. If all pages remain in one protected tool group, mock baseline counting first exceeds 100k on page 33 and peaks at 117409 on page 49, requiring 136524 including rescaled safety. With no trusted prefix, the first crossing is page 9 and the page 50 estimate is 287872, requiring 315958. Actual #22 with a baseline estimated only 37503. S appends bridge results directly. No fixed Pi turn count was found to exclude this case. P native limits and this access pattern remain untested. Neither hypothetical is a gate.

若确需覆盖后一固定形状，可从 320000 试验，当前无支持档。S 取模型目录与部署较小者，当前目录 100 万；[P 原版](../issue125-calibration/verification.md) 配置数字范围至 1 亿，非服务保证。[修订版](../issue125-calibration/X1.md) 加载器仅允许 100000/68000，限本地受许可研究。改窗须另核配置、构建和许可。原链可能不再触发压缩，须重验两个来源、采用后请求、重启、预算及 #125 cold；F 按实际生效版本和私题重验，保留缺测。不得沿用旧时点或改产品凑窗。

For the latter shape, 320000 would be a diagnostic starting point outside the supported settings. S takes the smaller of catalog and deployment, with a 1M catalog here. Stock P accepts configuration values up to 100M, which says nothing about actual service capacity. The local research revision only loads 100000/68000. Recheck configuration, build and license before any change. Larger windows may suppress natural pressure. Revalidate both sources, adoption, restart, role budgets and #125 cold, then rerun W and verify the effective configuration and private workload before F. Never transplant trigger positions.

## 复算 / Replay

`$ROOT` 位于非部署检出 `.local/benchmark` 下。私有目录 0700、文件 0600，独立普通副本，无链接。G 按 H1，rb 按 R-B 原顺序放八个完整 `{s1,p1,s2,p2,p3,s3,p4,p5}-bundle` 与 `s125-{cold,64000,32768}-v2.json`。按下表顺序将 H3 已封存目录以原名复制到 ROOT。私有 `seals.json` 为 `{"S-W3":["<run>","<sha256>"],...}`，使用独立交接摘要。双臂 R08 按实际 inputs 摘要相等校验。私有输出不得发布。

Use fresh, link-free local copies under a non-deployment checkout's private benchmark root, directories 0700 and files 0600. Restore G per H1 and rb with the eight full R-B bundles and three cold reports named above. Copy each sealed H3 directory by original name to ROOT. In private seals.json map each label below in order to its run directory and independent digest. The reader verifies matching R08 input digests. Keep output private.

```sh
umask 077
export ROOT="$PWD/.local/benchmark" BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1
export V3_PRIVATE_PACK="$ROOT/G"
npm ci --offline --ignore-scripts --no-audit --no-fund --logs-max=0
npm run check
node --import tsx --test --test-concurrency=1 test_case/offline/benchmark/measurement-formal-{capacity,schedule,materials,window}.test.ts
node --import tsx scripts/issue8-capacity.ts "$ROOT" > "$ROOT/capacity.json"
shasum -a 256 "$ROOT/capacity.json"
```

| 键 / Key | H3 seal SHA-256 |
| --- | --- |
| S-W3 | `caa0354452b80b52441e3a0ff2aa43022ba72d4900be1a79588110428fa74e77` |
| S-R08-A-old | `864bed2024eb9fb3b714e36f68bb5abbb320f427829f1721f70acd81244b28a8` |
| S-R08-A | `87b7c9ecbd3091061e5df1cf7f12bb1bc1dc08d80973340735c5a738a2d568cb` |
| S-R08-B | `b85333ecc4913da47bf115b7131d50e6d076dabfe41fbc8ec6518afdb840fbd1` |
| S-X01-A | `940b32a524cb1b263fc4939e4dad6968c9320ef9018c57277d119ff7fc576893` |
| P-W3 | `ce9af636abadf7e7dc4dcb87b88fcef4523c51f83feab8d8815eee72d5f7dd7d` |
| S-X01-A-prefix | `eeb370e4ba2d12102369f933a2e71732af0bff10aace5ccfdf75011663d68106` |
| P-R08-A | `b8cbc8bd0d5bb45bf21b474acbcd71895fe0f5c49a3e515ebaac097a5ec2fd98` |
| S-X01-A-v2 | `d5e54c582ba8f7dc5c9cf55a242bd642a2d9b3b059e0ddb52910d8e65bf7328d` |
| P-R08-B | `f47d6d26228b2bfb447059b706be44c61ad48182122f1789423d6bd26bb8e844` |
| S-W3-v2 | `0b64889f576f82aa3840790489967a524c85a5c8b06ba21e73cb6bc07650b502` |
| P-W3-v2 | `70eb0bfab0f68589b5bad3e75d8a81afab846293bed65cdb207411ce86afdb72` |
| S-X01-A-v2b | `05147f9b49f80cd3cc6f31eaafd1d454a5b4d74358d9a4c34f9c2a0bfd9ac500` |

私有输出 / Private output SHA-256 `31298aaf975c68433e5a11fb1bf480b07048e9969f51bdc62b894c4058678d4f`。

- R-B 8/8 逐包核清单、报告和封存，619/619 次。H3 13/13 封存、1618/1618 次，含旧版与中断前缀。cold 28 次及两份首错，合计 2265 条请求核算。旧版与中断不作选窗通过证据。首检空子模块缺 Core，按锁从本地 Git 对象恢复递归依赖。跨检出直接回放触发目录保护，改在专属副本核验。s1 报告无逐次可用量，从已核封存补回。类型检查通过。容量 6/6，含相邻测试合计 21 通过、0 失败、1 跳过，双禁派发跳过 H2 模拟停续。
- Verified manifest, report and seal for all eight R-B bundles and 619/619 calls. Replayed thirteen H3 seals and 1618/1618 calls including the older run and interrupted prefix. Cold adds 28 calls and two first failures. Total 2265 request calculations. Historical and incomplete rows cannot admit a window. Missing Core imports required pinned recursive local checkouts. Cross-checkout replay hit the root guard and was repeated on private copies. Recovered s1 budget fields from its verified seal. Type check passed. All six sizing tests passed. Including neighboring tests, 21 passed, none failed, one H2 simulated stop/resume skipped under double disable.
