# #7 计划复核 / Plan review

[中文](../../fix_20261213_issue7_measurement.md) · [English](../../fix_20261213_issue7_measurement.en.md) · [索引 / Index](../../README.md)

## R1 · 2026-12-13 · CHANGES_REQUIRED

独立复核对象为 `82c6b42c98684e90007b7abe8df789afe0f67a57` 的两版计划及索引。复核者查阅复核流程、SUT 锁、包脚本、数据集选择、测试清单、pi 固定点及 Core 预算、诊断、API 与 OpenAPI。未联网核对 Stage E、#146 或 D2，未执行 git diff。

The independent reviewer read both plans and the index at `82c6b42c98684e90007b7abe8df789afe0f67a57`, the review workflow, SUT locks, scripts, dataset selection, test list, pi pins and Core budget, diagnostics, API and OpenAPI. No online verification of Stage E, #146 or D2 and no git diff were performed by the reviewer.

唯一阻塞项为 S/N 的实发请求验收依赖 R。采纳方案 (a)，F 后优先 R，S/N 等 F、R 验收后共用 startCapture。§2 与 §6 已同步。另采纳剩余缺测逐项核查、来源包映射、v2 定向回归和双锁隔离反例。ProkBot 受阻时保留 NOT_TESTED 和未完成项，向 #8 移交仍须注明缺口。等待回审。

The sole blocker was the S/N dependency on R for actual requests. Adopted option (a) in §§2 and 6. Prioritize R after F, then start S/N after acceptance of F and R using shared startCapture. Added per-row gap checks, source package mapping, targeted v2 regressions and dual-pin isolation negatives. Blocked ProkBot checks stay NOT_TESTED and incomplete even when handed to #8. Re-review pending.

## R2 · 2026-12-13 · PASS

独立复核对照 #7 及 #145 补充、R1 及处置，核查 `21f66201fe52c070e299d0ec04f44dcd3f2930a8` 的中英文计划和索引。本轮为只读计划复核，未运行测试。唯一阻塞已解除。F 后优先 R，S/N 等 F、R 验收后共用 `startCapture`。各包写入范围不重叠，依赖无环，验收映射覆盖 12 项。复核确认 H 的余下 27 行核对、v2 回归、双锁隔离反例和 ProkBot 阻断口径均已写入。ProkBot 若持续受阻，第 12 项保持未完成。

The independent reviewer compared both plans and the index at `21f66201fe52c070e299d0ec04f44dcd3f2930a8` with issue #7, its #145 addendum and the R1 disposition. This was a read-only plan review with no tests. The blocker was resolved. R follows F as the first priority, and S/N wait for both packages before using their shared `startCapture`. Package paths do not overlap, dependencies are acyclic and the acceptance map covers all 12 items. The review confirmed coverage for the remaining 27 historical rows, targeted v2 regressions, a dual-pin isolation negative and the ProkBot block policy. Item 12 remains incomplete if ProkBot stays blocked.
