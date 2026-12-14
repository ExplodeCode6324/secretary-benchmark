# 计划与证据 / Plans and evidence

| 议题 / Issue | 计划 / Plan | 状态 / Status |
| --- | --- | --- |
| [#8](https://github.com/ExplodeCode6324/secretary-benchmark/issues/8) | [三系统两轨正式联调](fix_20261214_issue8_formal.md) · [Formal comparison](fix_20261214_issue8_formal.en.md) · [H1 私题核验 / Private audit](evidence/issue8-formal/H1.md) · [H4 排程 / Schedule](evidence/issue8-formal/H4.md) · [H6 宿主 / Host](evidence/issue8-formal/H6.md) · [R-B 脚本校准 / Scripted calibration](evidence/issue8-formal/R-B.md) · [W01](evidence/issue8-formal/W01.md) · [W02](evidence/issue8-formal/W02.md) · [容量 / Capacity](evidence/issue8-formal/Capacity.md) · [P4 宿主与默认 / Host and defaults](evidence/issue8-formal/P4.md) · [P4 ProkBot](evidence/issue8-formal/P4-ProkBot.md) | **P4 R5 PASS_PENDING_CI。** W01/W02 永久只读。128000/87040 为 ProkBot 新测起点。已交离线宿主候选，未选窗。R-Core、F/E/G/D 与候选 CI 待办。pi-hermes 和 LongMemEval 延期。 / W01/W02 read-only. ProkBot defaults to 128000/87040 for new tests. Offline host candidate delivered. No window selected. R-Core, F/E/G/D and candidate CI pending. Pi-hermes and LongMemEval deferred. |
| [Core #125](https://github.com/ExplodeCode6324/Secretary/issues/125) · ProkBot 100k | [扩展计划](fix_20261213_issue125_prokbot.md) · [Extension plan](fix_20261213_issue125_prokbot.en.md) | R3 计划通过，[X1 加载核验 / X1 loading checks](evidence/issue125-calibration/X1.md) · [X2 离线核验 / Offline checks](evidence/issue125-calibration/X2.md) · [X3 实测与首错 / Runs and first failures](evidence/issue125-calibration/X3.md) · [配置 / Configs](evidence/issue125-calibration/X3.json) · [V 连续实测 / Continuous trial](evidence/issue125-calibration/V.md) · [H2 送审 / Local review package](evidence/issue125-calibration/local-pr.md) · [K](evidence/issue125-calibration/K.json) · 仅修订版配对实验有 100k 交集 / Paired 100k qualified only with revised ProkBot. [历史复核 R1 / Historical R1](evidence/issue125-calibration/local-pr.md#实施复核-r1--implementation-review-r1) `d9ef145` PASS_PENDING_CI · [#13](https://github.com/ExplodeCode6324/secretary-benchmark/pull/13) 已合入 / merged at `fa23d95` |
| [Core #125](https://github.com/ExplodeCode6324/Secretary/issues/125) | [计划 §4 / Plan §4](https://github.com/ExplodeCode6324/Secretary/blob/6256e38329ea2eb474a1c5d2fa7a278972928f53/docs/fix/fix_20261213_issue125_integration.md) | [E 历史校准，原版共同窗口未证实 / Historical E calibration, stock common window unresolved](evidence/issue125-calibration/verification.md) |
| [#7](https://github.com/ExplodeCode6324/secretary-benchmark/issues/7) | [中文](fix_20261213_issue7_measurement.md) · [English](fix_20261213_issue7_measurement.en.md) | [R2 计划复核通过 / R2 plan review passed](evidence/issue7-measurement/plan-review.md#r2--2026-12-13--pass) · [实施 R3 PASS_PENDING_CI / Implementation R3 PASS_PENDING_CI](evidence/issue7-measurement/local-pr.md#实施复核-r3--implementation-review-r3) · [PR #12](https://github.com/ExplodeCode6324/secretary-benchmark/pull/12) 已合入 / merged at `8e2acce` |

## #7 有限窗口测量 / Finite-window measurement

- 操作 / Operations: [中文](../measurement.md) · [English](../measurement.en.md)
- 分包 / Packages: [F 来源 / Sources](evidence/issue7-measurement/F.md) · [R 运行证据 / Runtime evidence](evidence/issue7-measurement/R.md) · [S Secretary](evidence/issue7-measurement/S.md) · [N pi + ProkBot](evidence/issue7-measurement/N.md) · [M 生命周期 / Lifecycle](evidence/issue7-measurement/M.md) · [G 私有题与评分 / Private suite and grading](evidence/issue7-measurement/G.md) · [H 历史复算 / Historical replay](evidence/issue7-measurement/H.md) · [L LongMemEval](evidence/issue7-measurement/L.md)
- 验收 / Acceptance: [计划复核 / Plan review](evidence/issue7-measurement/plan-review.md) · [组合验证 / Integration](evidence/issue7-measurement/integration.md) · [R1 修订 / R1 revision](evidence/issue7-measurement/revision.md) · [封存 / Archive](evidence/issue7-measurement/archive.md) · [本地送审 / Local review](evidence/issue7-measurement/local-pr.md)

## 历史入口 / Historical records

[独立发布](standalone-publication.md) · [Standalone publication](standalone-publication.en.md) · [#122 native GO](issue122-native-go.md) · [Native run](evidence/issue122-native-20261128.md) · [Results](evidence/issue122-native-results.md) · [Stage D operator](../issue122-stage-d/operator.md) · [Core E2](https://github.com/ExplodeCode6324/Secretary/blob/ecea5c2df5606db218452c4815b251ae09a31b8a/docs/fix/archive/evidence/issue122-capability/stage-e.md)

各轮记录在 `evidence/issue7-measurement/` 下与计划双向链接。保留首错与未测边界，只公开脱敏回执。
Link each round in `evidence/issue7-measurement/` back to its plan and add the return link. Preserve first failures and gaps. Publish only sanitized receipts.

## Core #189 · 角色预算读取 / Role-budget reader

[独立 X 回执 / X receipt](evidence/issue189-reader.md) · [Core #189](https://github.com/ExplodeCode6324/Secretary/issues/189) · X 已整合 #13 并固定 K2。递归取回、默认 F、隔离 worker 和本地 verify 通过，待最终复核与 CI。 / X integrates #13 and pins K2. Recursive retrieval, default F, isolated workers and local verify passed. Final review and CI are pending.
