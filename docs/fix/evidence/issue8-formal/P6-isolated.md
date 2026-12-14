# #8 P6 隔离验收 / Isolated acceptance

2026-12-15 HKT · [计划](../../fix_20261214_issue8_formal.md) · [Plan](../../fix_20261214_issue8_formal.en.md) · [手册](../../../formal.md) · [Guide](../../../formal.en.md) · [实现](P6-host.md) · [B1](P5-B1.md) · [B2](P5-B2.md)

## 运行版本与复核 / Execution and review

`codex/issue8-p6-host` → `main`，基线 `c8fd7e72a62a41bc6aabee6acecb3e6873c2faaf`。干净执行提交 `f3cd840fa37f675e1475623755a368a92ea23e2c`，来源 `1f7ff3b6ca828a4ef1f3238c013f5e2bd075ea77cab78b67f061a3b48c23ac1c`。S `bc3dd949ab000e43e23d4339ffe3e0b3f53b4e81`，两份 Pi、两份 SUT 及依赖锁、`s125-p5-cold` 的 closed、配置、报告均与 B1 相符。双禁重读冷启。Node 22.22.0、PG 18.6、无挂载 Lima 2.3.0 aarch64。仅本地脚本，128000 / 87040，沿用七档和原生审批例外。真实模型、身份、费用与共同窗 UNKNOWN，正式和评分各臂 0/108。

B1、B2 两份文档与 P5 相同。53 条摘要逐项核对，28 条直接核原文件，25 条核既有回执、报告或指纹的记录值。P4 对照和 W03 报告只核历史引用。

The B1 and B2 receipts matched P5. Of 53 digest entries, 28 were checked against original file bytes and 25 against earlier receipt, report or fingerprint values. The P4 control and W03 report used historical references only.

The clean execution commit, source fingerprint and Core revision are listed above. Checked both recursive Pi copies, both SUTs, dependency locks and the same-version cold seal, configuration and report against B1 with dispatch disabled. All runs used local scripted endpoints, the original window, threshold, seven tiers and native approval exception. Live behavior, identity, cost and the shared window remain unknown. Zero formal runs or grades out of 108 per arm.

本机独立 Claude Code 复核 `feab3dc` 至上述执行头的实现差异、P6 英文计划及 work、authorization、native 全文，**PASS_PENDING_CI**。原文 SHA-256 `b8030f86ca9cb40cf5806f3e669566cec215c4948323c53faeea328e61afb56d`。仅看所提供的材料，未访问仓库、原件或 CI，未执行命令。以下为验收者对四项建议的核对。

An independent local Claude Code review of the supplied implementation diff, English P6 plan and full work, authorization and native modules returned **PASS_PENDING_CI**. The reviewer ran no commands and did not inspect the repository, seals or CI directly. The acceptance executor addressed four non-blocking points.

- `formal/journal.ts` 的 append 和 replay 均替换 head 对象。保存的 proofHead 指向原值。迟启负例首次走完整 `v3/secretary/index.ts` 恢复边界。除原检查，还独立从封存核对相邻事件及父摘要、owner、generation 和 session。
- Both append and replay replace the head object. The saved proofHead keeps its original value. The late case first exercised the full adapter boundary. A separate sealed read checked consecutive events and parent digest plus owner, generation and session.
- `sandbox.call` 在检查 worker 失败前读取计时，`index.ts` 在 finally 写回执。无效诊断或写入异常可能遮蔽原错误。未注入这两类故障，验收要求计时、原生事件与错误一致。缺证即停。
- Timing validation precedes the worker error check. A bad timing field or a failing final record write could obscure the original failure. These two faults were not injected. Acceptance requires matching timing, events and failures. Missing proof stops the run.
- `FORMAL_INVENTORY_TIMEOUT` 包含父端同步工作和回调排程，不能单独归因于线程。下表分列。
- The inventory timeout includes synchronous parent work and callback scheduling. The breakdown below separates them where observed.
- `formal/host/window.ts`、`campaign.ts` 为传递两臂设置读取函数所需，另退役 W04。只在 window 路径做原生回环。没有改时限、工作量或产品。
- The window and campaign modules pass the arm reader through to the schedule. The window path also retires W04. Only window ran the native rehearsal. Product, workload and deadlines stayed fixed.

## W04 只读复验 / W04 read-only replay

原 P5 `3bb61ad8ffea79672cf9787ac034735d147d6d2a`，双禁 `window-report` 退出 1。失败 S seal `9c983925b6fcfb48307cf7d65ec2b2060488185a09c1122b4dd8b2ee1ccc5ff3`。报告原字节 SHA-256 `0b06d05407be0a80032483f32ea01f09bfc101bf9d7dffb6ea2bf9cbda591cf3`，原版排除、逐笔、日志重建和计时回执逐字节相同。S 14/34、接收 13/29、绑定处理 12/29，动作 15 UNKNOWN。原版 P 缺 cap、预留前零发送，修订 P 未启。INCOMPLETE、不可续、无选窗。

At the original P5 head the disabled CLI exited 1 and reproduced the exact report bytes, stock exclusion, wire checks, journal reconstruction and timing audit. S completed 14/34 actions, accepted 13/29 deliveries and bound and handled 12/29. Step 15 stayed UNKNOWN. Stock P lacked a cap and sent nothing before reservation. Revised P never started. The pair remains incomplete and cannot resume or select a window.

| pumpRetry 条件 / Rejection | W04 复核 / Reconstruction |
| --- | --- |
| observation | 0 · 734 事务、401 事件载荷、867 变更快照核链，末帧与首态全等 / 734 transactions, 401 event payloads and 867 snapshots verified, last observation equals first |
| count | 0 · 仅一个作业，前缀 306→346 / one job at prefix 306→346 |
| state | 0 · CAPACITY_BLOCKED |
| unresolved | 0 · 未知效果 0 / no unknown effects |
| active | 0 · 在途 0，58/58 HTTP 200 / no pending calls, 58/58 HTTP 200 |
| backlog | 0 · 1 CLAIMED |
| sent | 0 · 110040 > 109312，Main 未发 / unsent |
| owner | 0 · FAILED，epoch 1，generation 0，round 0 |
| due | 0 · 排期 300000 ms，到期 2026-12-14 18:19:13.378 UTC / valid 300000 ms schedule |
| early | 推断 0 · 退避返回 +3 ms / inferred 0 from observed return |
| late | 推断 1 · 监视开始约 +5066.339 ms，stderr mtime +5069.639 ms / inferred 1 from estimated monitor start and auxiliary stderr mtime |
| expired | 推断 0 · 总截止 2030-01-01 UTC / inferred 0 given the deadline |

按重建末帧与监视起点估计值复核 P6 的 `retryRejections`。worker 取时未保存，三项时钟判定均保留推断。原错误在 settle 前，`S_NATIVE_DRIFT` → `S_WORKER_retry_FAILED` → `FORMAL_SECRETARY_CAPACITY_BLOCKED`。命令监视 3.661 ms、零发送、零游标变化。无真正纠错尝试。

Re-evaluated the P6 predicates with the reconstructed final state and the estimated monitor start. No original worker timestamp exists. All three wall-clock predicates are inferences. The error chain above occurred before settle. Monitoring took 3.661 ms with no new sends or cursor change. No corrective request ran.

## 完整宿主 / Full host path

同头同安装交替五对，序号后 seq 表示串行、par 表示并行。每次从退避回执到可下令，含真实 P 运行库、镜像、全量 16079 项及 58 份脚本回执。逐对清单、摘要、spec、冻结及通过判定一致，5/5 线程已回收。零发送。每对节省 551.391–645.087 ms，中位 582.264 ms。此段无 300 秒等待、产品请求或真实身份读取。

Each numbered pair alternated serial (seq) and parallel (par) on the same installation. The interval covers backoff recording through readiness to issue a command, including P runtime and image checks, all 16079 entries and 58 scripted receipts. Lists, digests, specs, freezes and decisions matched. All five threads exited. Zero sends. Paired savings ranged from 551.391 to 645.087 ms, median 582.264 ms. No real backoff, product request or live identity access in this comparison.

以下均为毫秒，嵌套区间不可相加。deliveryMs 包含父端忙至收到回调，exitMs 到观察退出。costMs 为局部诊断开销，otherMs 为总时长减区间并集。无对应阶段用 —。

All values below are milliseconds. Overlapping spans do not add. Delivery includes time waiting for the parent callback. Exit ends when the parent observes termination. Cost covers local timing instrumentation. Other is elapsed time outside the union of recorded spans. A dash indicates an inapplicable phase.

| 顺序 / Order | totalMs | backoff | secretary | dependencies | prokbot | source | costMs | otherMs |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 seq | 2771.846 | 27.782 | 65.098 | 653.709 | 1389.938 | 560.890 | 0.130 | 1.217 |
| 1 par | 2126.759 | 24.106 | 55.354 | — | 1387.694 | 563.704 | 0.057 | 0.786 |
| 2 par | 2128.196 | 24.814 | 56.651 | — | 1382.308 | 576.481 | 0.032 | 0.608 |
| 2 seq | 2679.587 | 24.882 | 54.297 | 602.956 | 1369.858 | 571.446 | 0.057 | 0.636 |
| 3 seq | 2685.808 | 21.028 | 54.083 | 601.762 | 1366.532 | 586.061 | 0.031 | 0.597 |
| 3 par | 2103.543 | 23.930 | 57.792 | — | 1386.234 | 551.526 | 0.035 | 0.738 |
| 4 par | 2129.765 | 24.880 | 60.977 | — | 1369.402 | 585.175 | 0.033 | 0.621 |
| 4 seq | 2689.544 | 26.410 | 52.753 | 592.172 | 1363.943 | 589.736 | 0.064 | 0.609 |
| 5 seq | 2720.231 | 25.830 | 53.036 | 653.056 | 1342.603 | 588.827 | 0.031 | 0.641 |
| 5 par | 2100.309 | 24.819 | 58.364 | — | 1372.034 | 556.783 | 0.038 | 0.683 |

| 线程 / Worker | launch | startupMs | readMs | checksumMs | deliveryMs | exitMs | validation | join |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 par | 0.462 | 69.632 | 666.900 | 7.264 | 711.066 | 0.566 | 22.848 | 28.377 |
| 2 par | 0.162 | 59.239 | 660.882 | 7.538 | 721.547 | 0.131 | 21.438 | 25.486 |
| 3 par | 0.170 | 59.931 | 664.964 | 10.199 | 714.589 | 0.118 | 23.200 | 25.374 |
| 4 par | 0.147 | 58.748 | 662.808 | 7.515 | 712.597 | 0.165 | 20.867 | 26.231 |
| 5 par | 0.396 | 60.978 | 665.037 | 9.815 | 704.861 | 0.434 | 20.161 | 25.846 |

| 阶段 / Phase | seq · min / median / max | par · min / median / max |
| --- | ---: | ---: |
| totalMs | 2679.587 / 2689.544 / 2771.846 | 2100.309 / 2126.759 / 2129.765 |
| backoff | 21.028 / 25.830 / 27.782 | 23.930 / 24.814 / 24.880 |
| before | 3.619 / 3.670 / 7.693 | 2.824 / 3.736 / 4.108 |
| hostBefore | — | 2.120 / 2.350 / 2.406 |
| parallel | — | 1461.773 / 1471.201 / 1478.851 |
| launch | — | 0.147 / 0.170 / 0.462 |
| startupMs | — | 58.748 / 59.931 / 69.632 |
| readMs | — | 660.882 / 664.964 / 666.900 |
| checksumMs | — | 7.264 / 7.538 / 10.199 |
| deliveryMs | — | 704.861 / 712.597 / 721.547 |
| exitMs | — | 0.118 / 0.165 / 0.566 |
| validation | — | 20.161 / 21.438 / 23.200 |
| secretary | 52.753 / 54.083 / 65.098 | 55.354 / 57.792 / 60.977 |
| dependencies | 592.172 / 602.956 / 653.709 | — |
| prokbot | 1342.603 / 1366.532 / 1389.938 | 1369.402 / 1382.308 / 1387.694 |
| join | 27.347 / 27.858 / 32.768 | 25.374 / 25.846 / 28.377 |
| journalAfter | 1.836 / 2.060 / 3.908 | 2.641 / 2.746 / 2.905 |
| hostAfter | 1.808 / 1.898 / 3.266 | 2.074 / 2.237 / 2.325 |
| conditions | 2045.604 / 2058.369 / 2145.099 | 3.270 / 3.411 / 3.672 |
| compile | 10.927 / 11.841 / 14.020 | 9.482 / 10.760 / 11.161 |
| source | 560.890 / 586.061 / 589.736 | 551.526 / 563.704 / 585.175 |
| manifest | 0.095 / 0.100 / 0.111 | 0.090 / 0.093 / 0.104 |
| route | 0.645 / 0.651 / 0.677 | 0.630 / 0.682 / 0.754 |
| freeze | 0.729 / 0.758 / 1.057 | 0.744 / 0.746 / 0.925 |
| after | 4.067 / 4.143 / 6.434 | 3.341 / 3.476 / 3.805 |
| costMs | 0.031 / 0.057 / 0.130 | 0.032 / 0.035 / 0.057 |
| otherMs | 0.597 / 0.636 / 1.217 | 0.608 / 0.683 / 0.786 |

## 原生迟启与两次恢复 / Late guard and two recoveries

每次独立进程、种子、PG 库与 CLI 批次。均先核原版 P，缺 cap 在预留前拒绝，端点 0 次，停域后另冻同档修订版。脚本只改首次普通摘要 #6。第 1/2 段、前缀 0→55，items 为 4122 字节，超过 4096，Tx105 失败。输入 Tx139，第 10 动作 Tx145 的 Main 在本地拒发，Tx147 为阻断帧。三次 H2 #143 首态与 #144 退避记录紧邻，owner、session、generation 一致。以新域首次贯通完整宿主边界。退避按实钟 300 秒，未改变 `pump:false`、总截止或流监督。

Each process used a fresh seed, isolated PG database and CLI batch. In all three cases stock P stopped before reservation because the first cap was missing. The scripted endpoint received nothing from stock. Revised P was separately frozen at the same tier after verified stop. Only ordinary summary #6 was altered. The first of two segments at prefix 0→55 exceeded the 4096-byte limit with 4122 bytes. It failed at Tx105. The blocked input arrived at Tx139. Main was refused locally at Tx145 on step 10, with first observation at Tx147. In all three runs H2 events 143 and 144 were adjacent with matching owner, session and generation. The full host used a real 300-second retry schedule, unchanged pump mode, total deadline and stream supervision.

时间为 2026-12-14 UTC，除到期时分秒外单位均为毫秒。各时点相对原定到期，原生启动取阻断后同一作业唯一 `consciousness.started.occurred_at`，另读日志逐帧核序和摘要。无计时扣除。

Times use UTC on 2026-12-14. All durations and offsets are milliseconds. The origin is the original due time. Native launch is the unique post-block start event of that same job, independently checked against the journal chain. No timing cost was deducted.

| 场景 / Case | Main vs 109312 | 到期 / Due | 实等 / Wait | 返回 / Return | 下令 / Command | Worker | Settle | 原生 / Native | 下令余量 / Command spare | 原生余量 / Native spare |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| late | 116242 | 19:11:06.010 | 278517.874 | +3 | +8599 | +8599 | — | — | −3599 | — |
| recovery 1 | 116211 | 19:18:41.343 | 278472.753 | +2 | +3353 | +3353 | +3353 | +3373 | 1647 | 1627 |
| recovery 2 | 116196 | 19:26:55.927 | 277898.029 | +1 | +3547 | +3548 | +3548 | +3570 | 1453 | 1430 |

- **迟启。** 仅夹具在退避 head 公布后实等 5207 ms。全部 12 项只有 late=1，命令监视记录拒绝，settle 前错误链同 W04。无启动、无反馈、无新增发送、Tx147 保持。9/34 动作，9/29 接收，8/29 绑定，9 次 S 请求。动作 10 UNKNOWN，原生域已停并隔离，双禁报告退出 1、INCOMPLETE、不可续。
- **Late.** Only the fixture waited an extra 5207 ms after publication of the backoff head. Of twelve predicates only late was true. The command monitor recorded the same pre-settle failure chain as W04. No launch, feedback, send or cursor change followed. Nine S requests, 9/34 actions, 9/29 received, 8/29 bound. Step 10 stayed UNKNOWN. Shutdown and quarantine were confirmed. Double-disabled replay exited 1, incomplete and non-resumable.
- **恢复。** 两次均为同一代次 0、轮次 0→1。Tx149 原作业启动，反馈 #10 保持同段、总段数、系统及来源，候选字节上限 3276。Tx169 原作业提交，Tx249 提取合并并有周期证明。后续 55→95 作业另记，Tx261 有证明。Tx262 实际裁剪分别为 117949→54277 和 117934→54277，均未达到裁剪目标。Main #19 绑定原动作，Tx273 唯一处理。每次 20 笔，Main 9、摘要 8、提取 2、对齐 1。下令 stop 后原动作完成，10/34 动作、接收及绑定各 9/29。PAUSED 后经 H2 封为 INCOMPLETE，均不续，修订 P 尚未运行。两次正例全计，最小原生余量 **1430 ms ≥ 250 ms**。样本不能保证未来时延。
- **Recovery.** Both retained generation 0 and advanced retry round 0→1. Tx149 started the original job. Feedback #10 matched the segment, count, system and source, with a 3276-byte limit. The job committed at Tx169. Extraction merge and cycle proof followed at Tx249. A separate follow-on job covered 55→95 with proof at Tx261. Both actual crops at Tx262 are shown above. Neither reached its target. Main #19 followed within the same action. Tx273 handled the input exactly once. Each had 20 requests, comprising 9 Main, 8 summary, 2 extraction and 1 alignment. The requested stop waited for completion of the original action. Both finished 10/34 actions and received and bound 9/29 inputs. Both paused prefixes were sealed INCOMPLETE under H2 without resuming or starting revised P. Counting both attempts gives a minimum native spare of **1430 ms ≥ 250 ms**. These samples cannot guarantee future latency.

### 实钟分项 / Measured intervals

各列为毫秒，按单调钟。迟启的 backoff 包含夹具额外等待。monitor 涵盖命令至返回或拒绝，包含后续产品工作。启动门限只检查启动。未分解时间取退避返回后至 monitor 起点内未覆盖的区间。host/worker cost 不含事后写盘。

Monotonic milliseconds. Backoff in the late case includes the extra fixture delay. Monitor covers the command through result or refusal, including work after launch. Only launch has the five-second deadline. The unattributed interval is the time outside all recorded spans before monitoring begins. Local host and worker costs exclude later persistence.

| 阶段 / Phase | late | recovery 1 | recovery 2 |
| --- | ---: | ---: | ---: |
| backoff | 5258.216 | 49.175 | 37.657 |
| before | 18.336 | 12.472 | 7.167 |
| hostBefore | 6.831 | 5.640 | 3.224 |
| parallel | 2612.793 | 2586.680 | 2725.484 |
| launch | 0.871 | 0.804 | 0.494 |
| secretary | 101.350 | 94.028 | 92.773 |
| prokbot | 1507.948 | 1446.861 | 1704.340 |
| validation | 25.114 | 23.583 | 24.445 |
| join | 27.831 | 27.086 | 28.211 |
| journalAfter | 6.499 | 5.592 | 4.455 |
| hostAfter | 3.130 | 4.949 | 4.235 |
| conditions | 10.306 | 8.503 | 11.744 |
| compile | 12.768 | 12.437 | 12.418 |
| source | 626.927 | 626.091 | 698.777 |
| manifest | 0.234 | 0.103 | 0.101 |
| route | 0.745 | 0.691 | 0.771 |
| freeze | 0.832 | 0.774 | 0.785 |
| after | 8.438 | 8.047 | 8.714 |
| monitor | 2.310 | 35690.644 | 36009.008 |
| startupMs | 83.238 | 79.730 | 78.030 |
| readMs | 2482.488 | 2462.410 | 2603.150 |
| checksumMs | 7.715 | 7.946 | 6.554 |
| deliveryMs | 13.138 | 11.964 | 12.441 |
| exitMs | 0.256 | 0.201 | 0.157 |
| host cost | 0.227 | 0.252 | 0.229 |
| worker cost | 0.158 | 0.375 | 0.403 |
| other before monitor | 1.756 | 1.400 | 1.481 |

## 正常成对回环 / Ordinary paired rehearsal

1/1 **FIXTURE_ONLY**，约 1320 秒。真实 CLI 经 stock → status → resume → 双禁 window-report。原版 P 按预期在首个 Main 预留前因 FORMAL_CAP_UNKNOWN 拒绝，零发送。确认封存及停域后另冻修订 P。双臂输入、动作和机会一致。无额外阻断或原生重试。250 ms 余量验收只适用于上方两次恢复，不适用于正常回环。没有 selection。

The ordinary paired CLI rehearsal took about 1320 seconds. Stock P stopped before the first Main reservation because the cap was missing. It sent nothing. Revised P was frozen separately after stock sealing and verified shutdown. Both arms had the same inputs, actions and opportunities. No additional blocks or native retries occurred. The 250 ms acceptance threshold applies only to the two recovery attempts. The fixture produced no selection.

| 指标 / Metric | Secretary · MET | ProkBot native-budget-v1 · OBSERVED |
| --- | --- | --- |
| 动作、绑定 / Actions, bound | 34/34 · 29/29 | 34/34 · 29/29 |
| 请求 / Calls | 87 · Main 32, Task 1, summary 34, extraction 17, alignment 3 | 72 · Main 61, summary 4, extraction 3, verification 3, approval 1 |
| 原生工具 / Native tool | #81 sandbox_task_registry | #58 CallMcpTool |
| 维护步、毫秒 / Steps, ms | 1 / 205 · 1 / 386 | 174 / 179410 · 175 / 179487 |
| 来源、后继 / Sources, following wire | 12/12 → #38 · 12/12 → #81 | 12/12 → #28 · 12/12 → #56 |
| 峰值 / Peak | #85 alignment · 94922 + 4096 = 99018 | #37 summary · 95226 + 4096 = 99322 |
| 下界、余量 / Floor, spare | 104230 · 22582 | 99322 · 28678 |

- 每处 12 条来源逐条同序，均有原文退出、后继及重启证明，两次维护均在界内且静止。S 同域两次 boot。双禁按水位 555、1252 重读各 12 条来源、处理和提取键，上界 234、533，错 seal 被拒。S 动作 7–33 共 27 帧有 114 项辅助诊断不可用，调用 60、维护 27、召回 27。保留这些缺口。封存及请求预算仍可核，两臂和决定的 issues 均空。
- Each cut matched 12 ordered sources on both arms with raw exits, follow-ups and restart proof. Both maintenance opportunities stayed within bounds and quiescent. S booted twice in one domain. Double-disabled replay checked all 12 sources, handling and extraction keys per cut at watermarks 555 and 1252, upper bounds 234 and 533. A wrong seal failed. S retained 114 unavailable auxiliary diagnostics on 27 frames at steps 7–33, with 60 call entries, 27 maintenance entries and 27 recall entries. The seals and request budgets remained verifiable. Arm and decision issue lists were empty.
- P 每处截短 8 条。四次压缩采用为 18→20、37→39、46→48、67→71。提取与验证为 26→27、54→55、69→70。同域重启验证通过。159 笔中 158 笔关闭思考，仅 P #59 绑定原生审批，low/enabled、16000，推理用量 UNKNOWN。预算均在脚本界内。没有验证语义采用。
- P clipped eight entries at each cut. The four compaction adoptions and three extraction/verification pairs are listed above. In-domain restart was verified. Of 159 requests, 158 disabled thinking. Only P #59 matched native approval and used low/enabled with cap 16000 and unknown reasoning usage. All budgets met fixture limits. No semantic adoption was assessed.

### 停域与交接 / Shutdown and handoff

四个独立批次分别核新种子、新输入摘要、九个不同工作域。四个 PG18 回环库各用不同端口，关闭 Unix socket。均无 PID 文件或进程组，pg_ctl status 返回 3。Lima 无活动容器、自定义网络或锁，原有 8 个标记及 24 卷逐项未变。每次 stock 拒绝按合同保留一个标记及三个卷，修订 P 正常导出并释放本域临时卷。最终 12 个标记、36 卷。计时域仅作比较，绝不续用。未施加额外压力，未重置调整次数。

Verified distinct seeds and input digests across four CLI batches and nine separate work domains. The four PG18 instances used distinct loopback ports with Unix sockets disabled. None retained a PID file or process group. Each returned pg_ctl status 3. Lima had no active containers, custom networks or locks. All eight prior markers and 24 volumes matched. Each stock rejection retained one marker and three volumes. Revised P exported and released its temporary volumes. The final count is 12 markers and 36 volumes. Never resume the comparison domain. No extra pressure or reset of adjustment counts.

**W05 未启动。** 仅待调度验收后按手册重核最终干净提交、来源、同版冷启与配置，另冻全新非评分批号、种子、域和台账。原版优先，仍按原 5000 ms 和停止条件执行。W01–W04 只读。无真实模型请求、服务方凭据访问或账务查询。R-Core 实发、F/E/G/D、候选最终复核与 CI、终审、推送、合并、部署、关闭和归档均待办。

**W05 remains unsent.** Only after scheduler acceptance, follow the guide to recheck the final clean revision, source, same-version cold seal and configuration. Freeze a new unscored batch, seed, domains and ledger. Start with stock P and retain the original 5000 ms guard and stop conditions. W01–W04 remain read-only. No live model request, provider credential access or billing query. Live R-Core, F/E/G/D, final candidate review and CI, sign-off, push, merge, deployment, closure and archival remain pending.

## 证据 / Receipts

| 条目 / Item | SHA-256 |
| --- | --- |
| W04 guard | `0e1fb31455501607da3c59239fbd7130b9bfcb0bb82a1e7a04f33f25517a8089` |
| H1 + v3 G TAP | `246aca379fbf861686615c1a942dc88be48a6a5bde70651f86801c24c4a7f5a2` |
| Regression, first TAP | `f3c7dc2acfc53e963b8e70b76e497e81e2b19019fac357d176d1ad4855420833` |
| H2 B1 mock TAP | `2ff90052369813ea80555924d6cc3b8e7e884f38124b34b8afd1e9216551ad77` |
| Host comparison TAP | `2a06786255d32d8178dc25c0e180e25db9563864676c1969e48560ce1d300241` |
| late TAP | `519cf44229d1a8ef9c562cdee08a402597ba041b11158f28ea53ee9d6d2a1bc1` |
| late stock seal | `f35335a5e89a51fcb35e88ecfc28fcd782af10af2fa63c28353ee2f36d94cada` |
| late S seal | `64c927ad99e26711b8076d8189e8ff95a83eeeca2670c5d6db419d762a9d3ff0` |
| late S journal | `e638f0c94c50934ffac239c3a6cba5b874a9ce284ce513f17a3b4c754417da3f` |
| recovery1 TAP | `465b71703032b5cd3e90c78dad70972bdde7c6b0fba99ecfce39d834f647fe2a` |
| recovery1 stock seal | `b293daa5372a094781d07390920398239be3c66853ab4b84fbfe1d29b5c38e60` |
| recovery1 S seal | `0c9a5dd5d6429a5f97c57d6c926820be0854101fda6b0255cbb22ed20b997811` |
| recovery1 S journal | `23363e4710c5ac77d078095c57eae943a11b719ff8b695dc37a7020fd35f090a` |
| recovery2 TAP | `57b7750f33ef2edbb246239698ffad2c9e4b13772207193e666c943659cf2d3c` |
| recovery2 stock seal | `6bae38894a77fd5c12017c6928a362051e7b9a39a113ae6086fadd07e34d1273` |
| recovery2 S seal | `8f5a5dce7f6bfe8e2b4d75156854a27d4e24a972fc4b465c56a8dfebbd515e6f` |
| recovery2 S journal | `2e8ca074ea9396e24da88fd292a6f6c60e1a25fbd4aedd78d3bfc669c99432e0` |
| window TAP | `86344f8dc75ed2450e93f8db1fab4db766782c5300e6104491d118a2471ba3c8` |
| window stock freeze | `c02e2436a9ea5eda5117df251072cf8e9c7cf92074078aca750f446ef28f9476` |
| window stock seal | `69dc97c3412275ee402814fe3eda26a64a1ab6032b912cf1b765ebc7aa819f56` |
| window S freeze | `e1915053488f30b6df942351d859ebd92b1d021259af266b9561477003338a11` |
| window S seal | `6fbd6134d29dff2acc14c638d854437f7d8a97dadae4a2c15c0e3c94aa943a60` |
| window S journal | `609733ea8e5a0a8c13bfe5375a156bd419d658a22620a62fe405b9b91f90d07a` |
| window S adapter | `fff4aca740ce053d8374abb8c9bf0d45c2803ac25b81788462487a9699df6fd7` |
| window P freeze | `0dda5ab38f0f781ce4fad96db5f395386d501d1ee828609b980f4ae7d1f6b857` |
| window P seal | `a5af2e5538238e3d839f11fd858308358614f4c6e63ad0655d8b27e1a7099659` |
| window P adapter | `f4bc414f4f318eca68c9eded5b1c8f824454d605c1e237e230614bef24637062` |
| Window inputs | `cd440675e4c4609b1cf758e559186a70096e42719ff9bf1236af2b5db696260b` |
| Window decision | `f5d839903358bafa1f251c99ca83576a28045f49db77adb2b4f10fcc4beb9c3d` |
| Window report | `b6f5a9398322cf6d02a52a23e6dc3f65b3eed09287b2f5d07d191f3d3a46478a` |
| S sources TAP | `179d9846982300677e574dbcaf97cedf53a1dc719718d8ad8f78e97093a5cb75` |
| P approval request | `f160eaa45debfc70f11b3b5ac3dfffdb801b86b69b8033c1877354f54cd0255c` |
| P approval response | `aeba1b8752a4b79ad7ab03b237846575aeda77e0192671836f02bb1762590440` |
| Prior volume names | `b60e272f9af0f314c02245aa8bde7fcf4d6af55a705feef1f05e5c408489b9f6` |
| Final volume names | `4a92daab5a68d87368e7d790896d61b33632cc439ee139901e59733b3246aa59` |

## 复验与首错 / Reproduction and first failures

先核 P5 历史快照。在其原头双禁运行第一条 CLI，使用失败的 S seal，预期退出 1。其余命令从本轮干净执行头运行，保持专用 PG18、无挂载 Lima、测试者自有回环、原生运行库和 0700/0600 私有原件。所有原生测试串行独占。每次停域、核验并通过后才开始下一次。以下变量在本地解析。联合回归的第一条命令为首次使用的环境，仅用于追溯，复验请用其后两条之一。

Verify the private P5 snapshot first. On the historical head the first CLI command uses the failed S seal and should exit 1 with both dispatch paths disabled. Use the clean execution commit above for the other commands. Keep PG18 and mount-free Lima exclusive with local loopback, native installations and private 0700/0600 originals. Run serially. Verify shutdown and acceptance between each run. Resolve variables privately. The commented command records the original regression environment for audit only. Use the clean commands for reproduction.

~~~bash
umask 077
fixture() {
  env -i PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8 BENCHMARK_DISABLE_JUDGE=1 "$@"
}
offline() { fixture BENCHMARK_DISABLE_TARGET=1 GIT_OPTIONAL_LOCKS=0 "$@"; }
(cd "$P5" && offline npm run --silent benchmark -- formal window-report --run "$W04" --sha256 "$FAILED_SEAL")
offline npm run check
pack="$PWD/.local/benchmark/issue8-materials/G"
tests=test_case/offline/benchmark
offline V3_PRIVATE_PACK="$pack" node --import tsx --test --test-concurrency=1 \
  "$tests"/measurement-{formal-materials,v3-g}.test.ts
files=("$tests"/measurement-formal-{p4,h6,h6-private,h2,h5,schedule,window,resource,ledger,originals,secretary-wait,secretary-recovery,prokbot-progress,prokbot,prokbot-origins,h6-fault,inventory,retry-host}.test.ts \
  "$tests"/measurement-v3-{pair,f,generation,m,n,r,s,x2}.test.ts "$tests"/prokbot-budget-native.test.ts)
# First attempt, preserved FORMAL_DISABLED in H2
# fixture V3_PRIVATE_PACK="$pack" node --import tsx --test --test-concurrency=1 "${files[@]}"
# Actual H2 retest
env -i PATH="$PATH" LANG=en_US.UTF-8 V3_PRIVATE_PACK="$pack" node --import tsx --test --test-concurrency=1 "$tests/measurement-formal-h2.test.ts"
# Clean reproduction for all 27 files
env -i PATH="$PATH" LANG=en_US.UTF-8 V3_PRIVATE_PACK="$pack" node --import tsx --test --test-concurrency=1 "${files[@]}"
fixture BENCHMARK_H6_RECHECK=1 H6_CORE_ROOT="$CORE_ROOT" node --import tsx --test "$tests/measurement-formal-h6-recheck.test.ts"
# MODE=late, recovery, recovery, window
fixture BENCHMARK_H6_REHEARSAL="$MODE" H6_CORE_ROOT="$CORE_ROOT" node --import tsx --test "$tests/measurement-formal-h6-rehearsal.test.ts"
offline npm run --silent benchmark -- formal window-report --run "$BATCH" --sha256 "$DECISION"
offline H3S_SOURCE_SEALS="$S_SEALS" node --import tsx --test "$tests/measurement-formal-secretary-sources.test.ts"
~~~

- `npm run check` 通过。双禁材料 74 文件，11/11。27 文件联合回归首轮错误地沿用 fixture 的禁裁判环境，182 通过、1 失败、14 跳过。第 5 项 H2 专测本机模拟裁判通道，target 禁用后预期回环可用，得到 FORMAL_DISABLED。按 B1 的 env -i 无凭据 mock 环境仅重跑 H2 文件，27/27 通过。去重合计 183/197 通过，14 项为需另启用的 N 4、S 9、X1 1 探针。上方 27 文件命令为复验建议，并未再跑其余 26 份。独立的 H6 原生联调全部禁裁判。另有一次私有辅助脚本生成时的 sed 语法错误，改用追加写入，未启动设施。所有首错原位保留。
- Type checking and 11/11 double-disabled material tests passed over the 74 files. The first 27-file run accidentally inherited the fixture judge disable flag and returned 182 passes, one failure and 14 skips. Test 5 in H2 expected a mock judge channel after disabling target dispatch and got FORMAL_DISABLED. Repeated only the H2 file in B1's clean credential-free mock environment. All 27 H2 tests passed. Across both attempts, 183 of 197 distinct tests passed. The 14 opt-in probes comprise N 4, S 9 and X1 1. The 27-file command above is for reproduction. The other 26 files were not repeated. All separate native H6 runs disabled the judge. An early private helper generation failed on sed syntax before any service start. Switched to appending the replacement. Kept first failures.
- 覆盖 H2–H6、双臂、来源、身份合成样本、配置和文件漂移、重入、活动、线程异常及回收、未决效果、重复、早晚边界、停续、封存与报告。沿用 B1 的 C2 27/27、脚本长链与四条 R08 未决，B2 的实钟定时器再失败、Core 的待人工裁决对照及两版 P 加载。此次未重跑这些历史组，未复用旧响应。
- Coverage includes H2–H6, both arms, provenance, synthetic identity, configuration and file drift, re-entry, activity, worker faults and cleanup, unresolved effects, duplicates, timing boundaries, stop and resume, sealing and replay. Retained B1's 27/27 C2 comparison, long scripts and four unresolved R08 cases, B2's repeated timer failure, Core's pending-disposition control and both P load records. These historical sets were not repeated or used as responses.
