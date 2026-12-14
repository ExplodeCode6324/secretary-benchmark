# P7 · 失败计量与独立停域 / Failed traffic and domain shutdown

## 范围 / Scope

B7a 以独立固定摘要验证 H2 全成员和时间线，按原排程逐次对账，保留失败动作内的调用。核验监听器及隧道关闭、代际与所有权、原生停机、最终账本、操作与授权，离线重放沙箱效果。失败封存独立于暂停点。只有证据齐备且效果闭合的完成臂、秘书容量阻断或原版 P 全臂零发送的能力缺失可通过本检查。通用恢复异常、未决外效或缺证均阻断。通过检查只表示隔离成立，后续独立单元仍需宿主侧的批次、封存和授权校验。失败等级、正式准入与续跑资格不变。

B7a verifies all H2 members and the timeline against an independent pin, reconciles each call with the schedule and counts calls within failed actions. Replay checks listener and tunnel closure, generation, ownership, native shutdown, final ledger, operations and approvals against sandbox effects. Failure evidence is distinct from pause evidence. Only complete arms, Secretary capacity stops and stock P capability gaps with zero sends can pass, each requiring full evidence and resolved effects. Generic recovery exceptions, uncertain external effects or missing proof block the check. Isolation alone grants no new authority. The host must still check batch, seal and authorization before any independent unit. Failure grades, formal admission and resume eligibility are unchanged.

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

## 验证 / Verification

无凭据隔离环境，禁用目标和裁判。单并发 Node + tsx 运行 `measurement-formal-{isolation,p4,secretary-recovery,h6-fault}.test.ts`，16/16 通过。最后收紧校验后单跑 isolation 3/3 通过，`npm --offline --no-update-notifier run check` 通过。合成用例覆盖原版零发送全链、独立摘要错误、伪停域和错配证据，秘书部分样本覆盖失败帧、重试计时、操作与计量拒绝条件。首轮回放因临时 HOME 在检出内触发 `PROTECTED_AGILE_CHECKOUT`，改用独立空 HOME 后通过原保护检查。实现中首次类型检查出现缺失导出 TS2305 和相邻批次代码 TS2345，最终复查通过。

A credential-free isolated environment disabled target and judge. Single-concurrency Node with tsx passed all 16 tests across the four files above. After final guard changes, all 3 isolation tests and the offline type check passed. Synthetic tests cover full stock zero-send evidence, wrong independent pins, false shutdown and mismatches. Partial Secretary samples cover failed frames, retry timing, operations and metering rejection. The first replay hit `PROTECTED_AGILE_CHECKOUT` because temporary HOME overlapped the checkout. A separate empty HOME passed the unchanged guard. During implementation the first type check reported missing export TS2305 and adjacent batch code TS2345. The final check passed.

**NOT_TESTED** · 新版两臂原生全链、真实控制器、PG、Lima、模型、账务和正式批次均未运行。Full new native runs on both arms, live controller, PG, Lima, models, billing and formal batches were outside this offline check.
