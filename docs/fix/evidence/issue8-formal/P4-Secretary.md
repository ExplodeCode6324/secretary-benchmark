# #8 P4 · Secretary 原生恢复与只读补证 / Native recovery and read-only reconciliation

[计划](../../fix_20261214_issue8_formal.md) · [Plan](../../fix_20261214_issue8_formal.en.md) · [W02](W02.md) · [容量 / Capacity](Capacity.md) · [原生对照 / Native controls](../../../../test_case/offline/benchmark/measurement-formal-secretary-history.test.ts) · [切面复算 / Cut audit](../../../../test_case/online/benchmark/measurement/formal/secretary/sources.ts)

2026-12-14 · `codex/issue8-p4-secretary` → `codex/issue8-formal` · S `665f8d355b039b28d64da56e4b352468c9f7fdc2` · base `0aaddc8`

## 原生入口 / Normal service

全部新样本在独立域中使用真实 Core、PG、日常生产者与本地 SSE。Core、Pi、原始封存没有改写。新轨迹为 128000、五角色 off、原输出预算和原生时钟。没有发送上游、接触供应商密钥、评分、重答或改写维护数据。下述脚本端点按请求类型返回预设数据，故障对照只在首次普通摘要中省略两项必填字段，后续使用相同通用端点。它能检验有效与无效响应的处理，无法估计真实模型产生有效响应的概率。

Fresh isolated domains used actual Core and PostgreSQL, normal producer routes and local SSE. Core, Pi and the historical seal were unchanged. Fresh traces used 128000, reasoning off for all five roles, unchanged output limits and the real clock. No upstream dispatch, provider credential, grading, replacement answer or maintenance injection was involved. The fault control omits two fields in the first ordinary summary and then serves the usual role-based fixture. These controls exercise response handling. They cannot estimate the probability of a valid live model response.

- 生产版 `src/pi_secretary/src/backend.ts` 以默认参数调用 `serveCore`。隔离 worker 通过 `App.open` 指定独立数据库和本地模型并安装基准工具，定时器组沿用相同默认入口，自第一条输入开始拒绝手工 advance 和 retry。服务的 `api-v1.ts` 每 300 ms 调用 `app.pump()`。阻断时 `main-loop.ts` 的 drain 返回，`memory-maintenance.ts` 仍允许对已排期摘要检查 `summaryDue()`。到期后正常提交、提取、合并、裁剪，重新核预算。通过后回到 IDLE，后续 tick 处理原队列。测试端仅等待、投递和只读观察。没有调用 resume、compact 或手动推进。
- Production `backend.ts` uses the default `serveCore` configuration. The isolated worker points `App.open` at a private database and local models and attaches benchmark tools. Its timer control uses that default entry and rejects manual advance and retry from the first delivery. Every 300 ms the service calls `app.pump()`. A capacity block stops Main's drain but leaves native checks of the pending summary active. A successful due retry can commit, extract, merge, crop and pass the fresh budget check. A later tick drains the original queue. The harness only delivered inputs, waited and observed, with no resume, explicit compaction or manual tick.
- 加速批跑继承 #7 `e591454` 的 `pump:false`，初始动机未见明确记载。`app.settle()` 可连续驱动至多 8 次相同的泵并等待工作完成。P4 只在 H2 原动作还有唯一可证明排期、且无不明请求或效果时等待真实到期。首次拒发、首帧和作业状态先留存，待原时钟到期后再走通常 settle。若先解锁而队列尚未处理，可再 settle 一次。两种驱动的后台时序不同。定时器在等待时还留下两笔事务，静默批跑要求其前后水位一致。不能把这条严格检查照搬为定时器的无进展条件。
- The batch driver retained `pump:false` from #7. The original intent was not documented in the inspected records. `app.settle()` may run up to eight ordinary pump iterations and joins outstanding work. P4 records the initial unsent refusal, frame and owner before waiting for one eligible scheduled job. Unknown calls or effects stop this path. After the unshortened wait it uses ordinary settle, with one further settle only if the queue remains pending after unlock. The timer wrote two intervening transactions while the batch driver required a stationary watermark. Background scheduling therefore differs.

### 实钟对照 / Real-time controls

| 驱动 / Driver | 拒发 / Unsent | 首次失败与到期 UTC / Failure and due | 启动延迟 / Start lag | 实际裁剪 / Crop | 结果 / Result |
| --- | --- | --- | ---: | --- | --- |
| H2 batch | 116207 > 109312 | 14:18:45.882 → 14:23:45.882 | 99 ms¹ | 117945 → 54277 | #19 Main 53910, #20 tool continuation |
| Timer A | 116234 > 109312 | 14:18:23.224 → 14:23:23.224 | 117 ms | 117972 → 54277 | tx 264 IDLE, 273 HANDLED |
| Timer B | 116210 > 109312 | 14:24:26.812 → 14:29:26.812 | 217 ms | 117948 → 54277 | #19 Main 53910, tx 273 HANDLED |

¹ H2 worker +58 ms 进入 settle，作业的 `consciousness.started` 在 +99 ms。H2 从首次失败到结束 309209 ms，真实单独等待 297175.946 ms，余下包含派发及工作。三次逐条核对同一 W4 前 9 条的文本、通道、来源、生产者。首次摘要都是请求 6，step 10 本地阻断且未发出 Main。前缀 0→55，原代次 0，原作业第 1 轮，随后处理尾段至 95。H2 第 19 次请求与原输入绑定，第 20 次只读工具续调，21 次回执均已完成。主动停止于原动作完成后，封为 `PAUSED`，9/9 路由，非完整 W。双禁离线 `recoveredBlocks` 复核唯一后继及续调通过。两种推进方式都恢复到同一可用状态，阻断和裁剪前估值略有差别。

¹ The batch worker entered settle at +58 ms and Core recorded the retry start at +99 ms. Its elapsed time from failure was 309209 ms including 297175.946 ms of separately measured backoff. All three controls matched the first nine W4 texts, routes, sources and producers. Request 6 failed summary validation. Step 10 refused Main locally before sending. The original job advanced prefix 0→55 on generation 0, round 1. Subsequent work covered the tail to 95. H2 linked Main 19 and read-only tool continuation 20 to the same action. All 21 receipts and nine routes closed. It intentionally paused after completing the action. Offline `recoveredBlocks` verified the unique successor and continuation. This partial control cannot qualify W.

- 首次只交付 W02 八条历史输入时，定时器组摘要失败后仍 IDLE，Main 最高 96150/109312，未发生预期阻断。改用 W4 已封存的连续输入前缀。Timer A 采集程序将事件序号与事务水位比较，报 `S_NATIVE_TIMER_START`。只读重算完整 journal 链确认 tx 147 处阻断事件为 101，tx 150 的原作业重试事件为 105，tx 170 提交、250 提取合并、262 尾段完成、263 裁剪、264 解锁、273 处理。修复采集器后换域重测。Timer A 日志 SHA-256 为 `fa69c480880fb49911890e1cce79d33e6c4dcb93ea2b3dba533a70540cdbc985`。
- With the eight historical inputs alone the timer stayed IDLE after summary failure. Peak Main was 96150/109312. The next controls used the contiguous sealed W4 prefix. Timer A's collector compared an event sequence with a transaction watermark and raised `S_NATIVE_TIMER_START`. The intact journal chain showed event 101 by transaction 147 and event 105 in transaction 150. The original owner committed at 170, merged at 250, finished the tail by 262, cropped at 263, unlocked at 264 and handled the input at 273. The collector was corrected for a fresh domain.

Timer B 复验通过。距到期 1208 ms 时仍为同一失败作业和同一积压输入。重试开始事件、提取合并证明、裁剪、后继 Main 及唯一受理和处理全部匹配。完成观察时距首次失败 305038 ms。20 次本地接收，#20 为对齐。原始日志 SHA-256 为 `e2179ac8a1d2aaa7d8d5b87cbc44dbe6d020596e22ca3ec00bad215bb79d149e`。对应私有试验目录为 `.local/benchmark/p4-history/timer-w9pcDx`。各组独立 PG 均已核停。

Timer B passed. At 1208 ms before due, the failed job and queued input were unchanged. Retry start, extraction and merge, crop, successor Main, one acceptance and one handling were verified. The final observation came 305038 ms after failure. The last of 20 fixture responses was alignment. Batch and timer both returned to the same usable state despite small differences in estimates before cropping. All private databases stopped.

## 历史分支 / Historical branch

- W02 原封存 `c7ececcee1c7c7b2f437ae70f600c846f415582ee7b6e8c5ca8eeaf04dbef8e5` 保持 422 笔事务、30 条接收，未恢复或重发。#28 的 4 项均缺 `unfulfilled_commitments`、`task_refs`，失败前缀 179→209。#29 的 8192 个输出均为推理且 length 截断，#30 是对齐。原 100000 窗口本地拒发 104637 > 82712。移除整个 #29 历史估算仍为 89236 > 82712。128000 对同一个旧投影有 4675 余量，只能排除该静态越界。禁思考去掉 #29 的推理挤占路径，不能保证输出更短、摘要结构有效或不再阻断。
- W02's original seal retains 422 transactions and 30 receipts. It was never resumed or resent. All four entries at 28 lacked both required fields, blocking prefix 179→209. Request 29 spent all 8192 output tokens on reasoning and ended at length. Request 30 was alignment. The 100000-window projection failed locally at 104637 > 82712. Even excluding request 29 entirely leaves an estimated 89236 > 82712. Applying 128000 to that old projection gives 4675 headroom. Turning off reasoning removes that contention path. Summary validity, generated length and later capacity remain independent risks.
- 旧形状分支在独立新域保留 100000 窗口并使用本地历史回包。以来源身份和内容哈希映射新域标识，#29 原流不改，#30 用当前域通用对齐响应。事务为 419，非逐字节复现。最初 #5 约束来源映射失败，#6 顺序失配，#16 和 #22 新旧标识数量或顺序不同。随后 #30 未到期。保留失败，通过原文或授权来源一一绑定并实钟等待原节奏。停止、有效与持续无效三个独立对照均达到同一未发拒绝。有效组等待 206835.57 ms，到期后 +11 ms 推进，原作业提交，完成提取合并，106046→59049，#39 Main 58707，原输入仅处理一次。持续无效组等待 206821.886 ms，#31 再次失败，继续阻断且无后继 Main。另开 128000 无故障新域，8 次投递产生 20 次新请求，自 #2 分叉，装配与最终峰值为 71588、68514。没有把旧响应当作新模型输出。
- Fresh historical-shape domains used 100000 and local recorded streams. Fresh IDs were bound by content and authorized source identity. Stream 29 was unchanged. Alignment 30 used the ordinary current-domain fixture. These traces reached transaction 419. First failures involved the source authorization at 5, ordering at 6, differing ID sets or ordering at 16 and 22, then alignment 30 not yet being due. Those attempts were retained. Identity-based binding and real elapsed time restored the shape. Stop, valid-response and persistent-failure controls all reached the same unsent refusal. After 206835.57 ms waiting the valid control advanced 11 ms after due, committed and merged, cropped 106046→59049 and handled the input once with Main 39 at 58707. Persistent failure waited 206821.886 ms, failed again at 31 and remained blocked without a new Main. A separate 128000 control with no injected fault diverged at 2, with 20 new calls across eight deliveries and assembly/final peaks of 71588/68514.

## 封存与容量 / Seals and sizing

各行按 Main、Task、摘要、提取、对齐排列。保留私有 `.local/benchmark/formal-v1/<run>` 和对应同域目录，原始正文不入库。各工作量与 ProkBot 的同种子冻结一致。

Role counts follow Main, Task, summary, extraction and alignment. The private seal and same-domain data are retained separately from these public receipts. Each workload digest matches the paired ProkBot freeze.

| Run | 动作与投递 / Steps and inputs | Calls | Seal SHA-256 |
| --- | --- | --- | --- |
| `h3s-fixture-bc5e27dfa4.window.W-secretary` | 34 / 29 | 32/1/35/18/1 | `56e3039c845774c9d438d2a9a0cba39fec012d5d77585bf906054e0c9463cab1` |
| `h3s-fixture-237c503ef2.formal.E2-B2-X-01-X01-A-R1-secretary` | 18 / 13 | 68/0/51/6/0 | `b1adbbde8bbe75b1535efe22e34713253b0c3e83fd2bf69d1c633c9eeda12ee9` |
| `h3s-fixture-a62e9978da.preflight.E1-BR-R08-A-secretary` | 101 / 94 | 94/0/46/23/1 | `6b591d8b1a4b50ec95971ad7186c680a547f3789620242384909a2aafb2143ad` |
| `h3s-fixture-d68f52f0cc.preflight.E1-BR-R08-B-secretary` | 111 / 102 | 102/0/46/23/1 | `e21deee41b8320e55782d89ff7869f6aa9aa846e19e184d566de37c4276bc84d` |
| `h3s-fixture-c748a344b9.window.W-secretary` | 10 / 9 | 10/0/8/2/1 | `c89a51044f8a1d35336a68e94c44962edd470d3850321804741eca1016d1b8cf` |

| 批 / Trial | Main 峰值序号 / Peak | 最终 / Final | 装配 / Assembly | cl100k | X | 下界 / Floor | 余量 / Spare |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| W4 | 75 | 71095 | 71993 | 25899 | 84281 | 88717 | 37319 |
| X01-A | 11 | 41149 | 46567 | 8147 | 58855 | 61953 | 62745 |
| R08-A | 133 | 70034 | 75329 | 26177 | 87617 | 92229 | 33983 |
| R08-B | 133 | 70034 | 75423 | 26172 | 87711 | 92328 | 33889 |

- 四次完整封存的 548/548 次请求均 off。按宿主 `resident` 复算。取最终、装配、完整序列化、端点 prompt 最大值，另加 Main 输出 8192 和工具 4096，得 X。World 5793 已含于原生预算。预留 6400。原生方法为 `utf8_bytes_upper_estimate_v1`，端点 prompt 是脚本估算，不能作实付计量或推断健康扩窗需求。失效摘要期间的峰值独列。
- All 548 requests across the four complete seals used off. Host `resident` takes the maximum of final, assembly, serialization and fixture prompt, then adds 8192 output and 4096 tool tokens for Main. Native budgeting already accounts for World 5793. Safety is 6400. Native estimates use the UTF-8 upper bound. Scripted usage cannot establish billing or justify widening a healthy window. The fault peak is separate.
- W4 两段分别 12/12，18 个普通周期，事件上界 231、530，后续 Main 38、80，两处退出及重启后均为自然退出，`MET`。两次机会分别 79、1 步且在界内。X01-A 主动 5 次 list，每段 10 页，50/50 页均有后续请求，机制快照仅见 20 页。不能据此推断真实模型会主动扫描或正确回答。
- W4 covered 12/12 twice over 18 ordinary cycles with upper events 231 and 530. Subsequent Main requests 38 and 80 and both post-restart observations confirmed natural exit. Both opportunities were within limits at 79 and 1 steps. In X01-A five explicit list operations led to five ten-page batches. Subsequent requests witnessed all 50 pages, with just 20 visible at the earlier mechanism snapshot. Autonomous live use and answer quality remain untested.

## R08 只读补证 / R08 read-only supplement

原有 A/B 各 23 个周期的 Core 状态均为 COMPLETE。诊断 `maintenance-diagnostics.ts` 在每个周期把来源和提取键各限制为 20，3 个周期未完整展示。翻页得到更多周期，无法补全单个样本。另 `observer.ts` 只查 MASTER 的请求回执，16、6 条非 MASTER 输入无该渠道的处理字段。由此原观测分别 20/53、15/38。两次维护都在界内，后续 Main 91、162，出口自然退出。原压力与冷读前提保留 `UNRESOLVED`。

Core completed all 23 cycles on both branches. Diagnostics sample at most 20 sources and keys inside each cycle. Three cycles exceeded that limit. Pagination exposes additional cycles without expanding their samples. The observer also queried request receipts for MASTER only. Hence 16 and 6 non-MASTER inputs lacked that handling field. Original coverage was 20/53 and 15/38. Both opportunities finished in bounds, with follow-up Main 91 and 162 and natural exits. The original pressure and cold-read verdicts remain unresolved.

双禁下 `fullCutSources(run,digest)` 从原封存校验已终止的单一宿主周期和同域 journal 链。可含计划内重启，不接收暂停再接续、多次停机、撤回、附件或不完整封存。每个切面仅使用当时水位及之前的记录。核实原生产者、原文、去重键、受理及处理各一次、实际 Main 路由、唯一消息事件、同周期清单和证明、原 owner、提取任务及合并。事件上界通过 `log_records` 精确映射到事务，再与完成事务和水位比较。独立补证只证明同周期处理。未分配提取键的输入不算逐条提取，不能推断语义采用、任务正确或给分。真实新域若缺任一锚点则保持缺证。

With both target and judge disabled, `fullCutSources(run,digest)` verifies one closed host lifecycle and the original domain journal. Planned restarts are supported. Paused and resumed hosts, multiple stops, withdrawals, attachments and incomplete seals are outside scope. Each cut uses its own cursor and prior evidence only. The audit checks original producers, bytes, deduplication, unique acceptance and handling, actual Main routing, message events, the same cycle manifest and proof, owner, extraction jobs and merges. Event boundaries map through log records to transactions before comparison with completion and cursor positions. A missing anchor remains unresolved. These results establish processing. They cannot prove individual extraction without a key, semantic use, task correctness or grading credit.

| A 与 B 各自 / Each | 事件 / Event | 所在事务 / Transaction | 水位 / Cursor | 周期 / Cycles | 原处理字段 / HANDLED | 原覆盖 / Coverage | 补证 / Verified | 有提取键 / Keyed |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| step 55 | 716 | 1340 | 1411 | 13 | 37 | 20/53 | 53/53 | 39 |
| step 94 | 1262 | 2537 | 2618 | 23 | 32 | 15/38 | 38/38 | 32 |

## 复核入口 / Replay

- 接口 `04a1795`、原生阻断 `b8155e7`、后继唯一性 `7814e1e`、历史控制 `e9e559a`、补证 `45ae7c8` 与事务定位 `1d8ded5`、默认定时器 `874e026`。初版类型检查的类型及回调不匹配已修正。此前私题校验 `H4_POLICY_DRIFT` 为旧公共脚本与 P4 策略不同步，合入宿主后复验。补证审阅发现事件上界曾与事务序号混比，已改为按日志定位并在 A/B 原封存重算。
- The revisions above cover the interface, block handling, successor identity, historical controls, source proof, transaction mapping and production timer. Initial type and callback mismatches were corrected. The old shared script's policy mismatch cleared after host integration. Review caught a comparison across event and transaction counters in the supplemental verifier. Both original seals were recomputed after mapping the event to its transaction.
- `npm run check`。双禁 / target and judge disabled, `measurement-formal-{capacity,materials,secretary-wait,secretary-recovery,originals,resource,p4}.test.ts` 32/32. `H3S_SOURCE_SEALS` is a JSON array of `[run,digest]` pairs for `measurement-formal-secretary-sources.test.ts`, 1/1 including wrong-seal rejection. Local-only `measurement-formal-secretary.test.ts` uses `H3S_RECOVERY=1` and the private W4 seed. Historical controls use `ISSUE8_W02_ROOT` and `H3S_HISTORY=stop|recover|fail|fresh|timer`. The timer also requires the listed W4 seal. Raw data and local seeds stay private.
