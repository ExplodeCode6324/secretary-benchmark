# P7 · 失败计量与独立停域 / Failed traffic and domain shutdown

## 范围 / Scope

B7a 以独立固定摘要验证 H2 全成员和时间线，按原排程逐次对账，保留失败动作内的调用。核验监听器及隧道关闭、代际与所有权、原生停机、最终账本、操作与授权，离线重放沙箱效果。失败封存独立于暂停点。只有证据齐备且效果闭合的完成臂、秘书容量阻断或原版 P 全臂零发送的能力缺失可通过本检查。通用恢复异常、未决外效或缺证均阻断。通过检查只表示隔离成立，后续独立单元仍需宿主侧的批次、封存和授权校验。通过隔离不会提升失败等级、获得正式准入或恢复资格。

B7a verifies all H2 members and the timeline against an independent pin, reconciles each call with the schedule and counts calls within failed actions. Replay checks listener and tunnel closure, generation, ownership, native shutdown, final ledger, operations and approvals against sandbox effects. Failure evidence is distinct from pause evidence. Only complete arms, Secretary capacity stops and stock P capability gaps with zero sends can pass, each requiring full evidence and resolved effects. Generic recovery exceptions, uncertain external effects or missing proof block the check. Isolation alone grants no new authority. The host must still check batch, seal and authorization before any independent unit. Isolation cannot upgrade a failed result or grant formal admission or resume eligibility.

## W06 · 只读回放 / Read-only replay

在专用临时目录中复制必要的封存成员，保留权限，以历史复核摘要运行 `verifyFormal`，核对冻结排程与规格，再离线对账。临时副本已清理，原件未改。下表只展示脱敏汇总。

Required sealed members were copied with private permissions to a dedicated temporary directory. Replay used historical review pins with `verifyFormal`, checked the frozen schedules and specs, and reconciled traffic offline. Temporary copies were removed and originals left intact. Only redacted totals follow.

| 指标 / Metric | Stock P | Secretary |
| --- | --- | --- |
| H2 成员 / 事件 · members / events | 35 / 20 | 345 / 194 |
| 首错 / First error | `FORMAL_CAP_UNKNOWN` | `FORMAL_SECRETARY_CAPACITY_BLOCKED` |
| 游标 / Cursor | 1 / 34 | 9 / 34 |
| 预留 / 已完成 / 未决 · reserved / complete / unresolved | 0 / 0 / 0 | 14 / 14 / 0 |
| 本地预留前拒绝 / Local refusal before reservation | 1 | 0 |
| 主 / 摘要 / 提取 · main / summary / extraction | 0 / 0 / 0 | 9 / 4 / 1 |
| 完成帧 / 失败帧内调用 · calls in complete / failed frames | 0 / 0 | 13 / 1 |
| 新诊断隔离 / New diagnostic isolation | BLOCKED | BLOCKED |

秘书 9 次交付、8 次处理、8 条路由已绑定、6 组双标识。末条仍为 CLAIMED，内部 UNKNOWN 保留。用量未知 0，服务模型版本仍为 UNKNOWN。两次裁切为 5/12、0/12。重试估算 124510 超过可用 109312，按原生时间较到期晚 3711 ms，失败前缀 65。旧两臂缺新版端点关闭证据，秘书缺最终原生状态与最终账本，P 缺新增原生绑定及最终账本。未补造历史证据。

Secretary had 9 deliveries, 8 processed, 8 bound routes and 6 dual identifiers. The last item remains CLAIMED with its internal UNKNOWN. All usage was known and serving model version remained UNKNOWN. Cuts were 5/12 and 0/12. The retry estimate of 124510 exceeded 109312 usable. Native time was 3711 ms past due and the failed prefix was 65. Both archives lack the new endpoint closure proof. Secretary also lacks final native state and ledger, and P lacks the added native binding and final ledger. No historical proof was backfilled.

## 首轮验证 / Initial verification

无凭据隔离环境，禁用目标和裁判。单并发 Node + tsx 运行 `measurement-formal-{isolation,p4,secretary-recovery,h6-fault}.test.ts`，16/16 通过。最后收紧校验后单跑 isolation 3/3 通过，`npm --offline --no-update-notifier run check` 通过。合成用例覆盖原版零发送全链、独立摘要错误、伪停域和错配证据，秘书部分样本覆盖失败帧、重试计时、操作与计量拒绝条件。首轮回放因临时 HOME 在检出内触发 `PROTECTED_AGILE_CHECKOUT`，改用独立空 HOME 后通过原保护检查。实现中首次类型检查出现缺失导出 TS2305 和相邻批次代码 TS2345，最终复查通过。

A credential-free isolated environment disabled target and judge. Single-concurrency Node with tsx passed all 16 tests across the four files above. After final guard changes, all 3 isolation tests and the offline type check passed. Synthetic tests cover full stock zero-send evidence, wrong independent pins, false shutdown and mismatches. Partial Secretary samples cover failed frames, retry timing, operations and metering rejection. The first replay hit `PROTECTED_AGILE_CHECKOUT` because temporary HOME overlapped the checkout. A separate empty HOME passed the unchanged guard. During implementation the first type check reported missing export TS2305 and adjacent batch code TS2345. The final check passed.

**NOT_TESTED** · 新版两臂原生全链、真实控制器、PG、Lima、模型、账务和正式批次均未运行。Full new native runs on both arms, live controller, PG, Lima, models, billing and formal batches were outside this offline check.

## 回审修订 / Review follow-up

- **隧道。** `formal/prokbot/index.ts` 以 `factory !== prokbot` 区分模拟驱动。上游 `route.kind` 独立选择脚本端点或供应商。`host/work.ts` 调用 `executeProkbot`，原生 `v3/native/prokbot.ts` 启动和恢复都调用 `connectGuest`。`formal/capture.ts` 仅接 Lima，在关闭和存活检查后记录结果。`measurement-formal-prokbot-lima.test.ts` 也以本地脚本端点调用原生启动和恢复，本轮仅阅读该用例。暂停和隔离现共用 `stoppedTunnel`。首次启动前暂停要求空前缀和 ABSENT，已启动原生域要求 STOPPED。模拟驱动仅可在回环测试中无隧道暂停，不能替代原生隔离证明。
- **计量。** 已完成但审计未通过、或完整回复落盘后解析失败，均记 `meters.invalid`。只有部分回复或预留无回执仍记 `unresolved`。两者均阻断，均不计入已核调用。用量缺失独立统计。
- **待审。** 被测 Core 的 `authorization.ts` 生成 WAIT_AUTH 与 PENDING 对，`application-service.ts` 的操作与授权分页及 `api/protocol.ts` 的投影保留双向标识和动作。`v3/secretary/observer.ts` 读取两份列表。隔离检查逐项核 ID 唯一、双向关联、作用域和动作一致、未决策未消费、未过期、未启动且无回执，不执行审批。
- **准入和旧读。** 原版 P 切换条件已收紧。全臂必须零预留、零发送，只有一次本地拒绝且不得存在替代上限 `max_output_tokens`。新 wire 审计还核对工具、来源、类型、阶段与动作序号。旧封存可只读核验，缺少新增停域证据的 PAUSED 不可直接恢复。上表是首轮 W06 两份 H2 的字节回放。它不证明旧 CLI 兼容性。I7 仍需独立核对 953 项操作者清单和严格 `window-report` 的 INCOMPLETE、不可续、无选窗及退出 1。
- **复测。** 新增秘书正例首次运行 4/7，三例因合成观察帧遗漏 `messages`、`issues` 出现 `ACTIONS/MALFORMED`。补足夹具后无凭据、双禁、单并发 isolation 7/7 及离线类型检查通过。合成 H2 经独立摘要与全成员读取，覆盖 34 步完成、29 条 BOUND 但压力不足，以及已交付 CLAIMED、摘要重试后仍失败且永久隔离两条路径。两种有效待审和 15 种拒绝条件均核验。此处只证明读取路径可达，仍须 I7 验证原生采证。

- **Tunnel.** The driver check in `formal/prokbot/index.ts` is `factory !== prokbot`. The upstream route separately selects a local script or a provider. The host calls `executeProkbot`. Native boot and resume both call `connectGuest`, which requires Lima. Capture records closure after checking liveness. The Lima test uses a local scripted upstream with native boot and resume. Only its source was inspected here. Both readers now use `stoppedTunnel`. A first pause before boot requires an empty prefix and ABSENT. Started native domains require STOPPED. A simulated driver can pause without a tunnel in loopback tests only.
- **Metering.** Completed reservations failing audit and fully captured responses failing parsing count as `meters.invalid`. Partial responses and reservations without receipts remain unresolved. Both block continuation and receive no audited call credit. Missing usage is counted separately.
- **Pending approval.** Core creates paired WAIT_AUTH and PENDING records. The API projections preserve operation, authorization and action identifiers. The observer reads both paginated lists. Replay requires unique reciprocal IDs, matching scopes and actions, no decision or consumption, valid expiry, no started effect and no receipt. No approvals are issued.
- **Admission and historical reads.** Stock P switching is stricter. It requires zero reservations and sends across the entire arm, a single local refusal and no alternate `max_output_tokens` cap. Wire replay additionally checks tools, source, kind, phase and action sequence. Historical seals remain available for read-only checks. Old pauses missing new shutdown evidence cannot resume directly. The initial W06 H2 replay above does not establish CLI compatibility. I7 still needs to check the 953-member operator manifest and verify that strict `window-report` exits 1 with INCOMPLETE, no resume and no window selection.
- **Retest.** The first expanded run passed 4 of 7. Three synthetic frames lacked message and issue arrays, causing `ACTIONS/MALFORMED`. After fixing fixture data, all 7 isolation tests and the offline type check passed with target and judge disabled. Pinned synthetic H2 archives covered a completed 34-step run with 29 bound deliveries and insufficient pressure, plus a permanently isolated failed summary retry with a CLAIMED input. Two valid pending approvals and 15 rejection cases were checked. This proves reader reachability. Native capture remains for I7.
