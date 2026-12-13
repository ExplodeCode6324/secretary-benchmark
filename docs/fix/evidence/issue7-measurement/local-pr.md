# #7 本地送审材料 / Local review packet

[议题 / Issue](https://github.com/ExplodeCode6324/secretary-benchmark/issues/7) · [中文计划](../../fix_20261213_issue7_measurement.md) · [English plan](../../fix_20261213_issue7_measurement.en.md) · [索引 / Index](../../README.md) · [计划复核 / Plan review](plan-review.md) · [组合验证 / Integration](integration.md) · [封存 / Archive](archive.md)

## 范围 / Scope

- `codex/issue7-measurement` → `main`，起点为 `37ad9a471aee553cfa63c15c96bdca5e914712d0`。独立固定 v3 Core，与历史 v1/v2 测量共享仓库但各按各自固定点执行。新增版本化只读观测、原生适配、有限窗口和生命周期取证、路由及 LongMemEval 预检、封存与离线重算。
- `codex/issue7-measurement` → `main`, based on `37ad9a471aee553cfa63c15c96bdca5e914712d0`. Adds a separate v3 Core pin, a versioned read-only observer, native adapters, finite-window and lifecycle evidence, private route and LongMemEval preflight, sealing and offline replay. V1/v2 keep their historical pins and contracts.

## 证据和交接 / Evidence and handoff

- [十二项验收对照](integration.md#十二项验收对照--acceptance-matrix)按议题顺序核对候选提交、命令、首错、复测、覆盖及缺面。[封存回执](archive.md)记录实际停止、成员核验、外部落盘和恢复重算。送审记录须写入复核真正使用的 HEAD。运行提交的指纹与最终审查提交若有差异，登记差异与影响。
- The [12-item acceptance matrix](integration.md#十二项验收对照--acceptance-matrix) and integration receipt record the executable candidate, commands, first failures, retests, coverage and gaps against the issue's 12 acceptance items. The [archive receipt](archive.md) records shutdown, member verification, external copy and restored replay. Record the exact reviewed HEAD at handoff. Document any difference between the execution commit and the review commit and account for its impact.
- 三臂脚本联调使用 `811d34b72b630f2e04d87d24270668b5e37bad2a`，11/11 样本已运行并封存，183/208 条计划投递有独立回执，捕获 386 次实际请求。整组 INCOMPLETE，Secretary dev 实验 100,000 缺 25 条回执，ProkBot 32,768 超限。ProkBot 较大窗口的非审批角色未观测输出上限，三臂共同可行窗口尚未确认。
- The three-arm scripted run at `811d34b72b630f2e04d87d24270668b5e37bad2a` ran and sealed 11/11 samples, with independent receipts for 183/208 planned deliveries and 386 actual requests. It remains INCOMPLETE with 25 missing Secretary dev receipts at 100,000 and a ProkBot overrun at 32,768. Larger ProkBot windows lack output-cap observations for non-approval roles, leaving the shared feasible window unconfirmed.
- 修订 `18df0cfeed74f846c8c5bf029adfc977f726c684` 单独复测 Secretary dev。原生 1,000,000 为 46/46 回执。实验 100,000 在第 22 条确认阻断即停，21/46 有回执，余 24 条含探针未派发，未评分。本提交未重跑三臂。各交付分母按提交、配置分别保留。
- Revision `18df0cfeed74f846c8c5bf029adfc977f726c684` reran isolated Secretary dev cases. The native 1,000,000 case had 46/46 receipts. The 100,000 case stopped at the confirmed block on import 22, yielding 21/46 receipts. The remaining 24 deliveries, including the probe, were withheld and the case was ungraded. This revision did not rerun the full matrix. Keep both runs tied to their own commits and profiles.
- 修订候选类型检查通过，I 定向测试 6/6，指定套件 91/113 通过、22 跳过，无失败。另保留首版指定套件 90/112 和补充回归 76/88 的分母。在线报告、导出、禁目标及禁裁判重算对照报告字节和摘要。
- On the revised candidate, type checking passed, the focused I tests passed 6/6 and the planned suite passed 91/113 with 22 skips and no failures. The first candidate retains 90/112 for the planned suite and 76/88 for the additional regressions. Online reports, exports and target/judge-disabled replays agreed byte-for-byte and by digest.
- 历史 E2 复算 810 行，755 行可按旧口径判 PASS/FAIL；其余 10 INFRA、27 NOT_TESTED、3 UNADAPTED、15 UNRESOLVED。LongMemEval 固定集静态核对 6 dev / 50 smoke，分别阻断 1 / 6。真实供应商记忆能力、自然遗漏修复率、正式分数和跨系统排名均未测。
- Historical E2 replay contains 810 observations, of which 755 have historical PASS/FAIL outcomes. Counts outside that denominator are 10 INFRA, 27 NOT_TESTED, 3 UNADAPTED and 15 UNRESOLVED. The fixed LongMemEval static inventory covers 6 dev / 50 smoke, with 1 / 6 blocked. Live memory performance, natural-omission repair rate, formal scores and cross-system rankings remain untested.
- [Secretary #125](https://github.com/ExplodeCode6324/Secretary/issues/125) 用 [v3 入口](../../../measurement.md) 和 [单臂配置](../../../../examples/measurement-v3/calibration.json) 继续做生命周期校准与窗口选择，在实验窗复核 ENVIRONMENT 材料的投影与退出及后续实际请求。[Benchmark #8](https://github.com/ExplodeCode6324/secretary-benchmark/issues/8) 随后冻结并正式执行。
- [Secretary #125](https://github.com/ExplodeCode6324/Secretary/issues/125) uses the [v3 CLI](../../../measurement.en.md) and [single-arm profile](../../../../examples/measurement-v3/calibration.json) for lifecycle and window calibration, including an experimental-window recheck of ENVIRONMENT projection, source exit and later requests. [Benchmark #8](https://github.com/ExplodeCode6324/secretary-benchmark/issues/8) owns the formal freeze and runs.

## 实施复核 R1 / Implementation review R1

2026-12-13 · **CHANGES_REQUIRED** · `0796cb985a58d032beeb0a189e6fce498ae7d67c` → `main@37ad9a471aee553cfa63c15c96bdca5e914712d0`

- 独立复核查阅工作流、议题与 #145 补充、差异清单、本记录、组合与归档回执、英文计划和指南、索引。检查 `report.ts`、`runner.ts`、`operator.ts` 第 120–475 行、窗口归约、Secretary 预算和窗口回读、原生窗口回读、退出和 LongMemEval 隔离、I 测试，并检索观察器和 S 回执。中文指南未逐句核对，未运行命令，未读取私有封存或 NAS，未核验托管 CI。
- The independent review read the workflow, issue and #145 addendum, diff inventory, this packet, integration and archive receipts, English plan and guide, and index. It checked `report.ts`, `runner.ts`, `operator.ts` lines 120–475, window reduction, Secretary budgets and Secretary/native window checks, exit and LongMemEval isolation, and I tests, and searched the observer and S receipt. It had no shell access, did not compare the Chinese guide line by line and did not verify private archives, NAS or hosted CI.
- **B1 采纳。** 原送审 HEAD 缺少逐项对照。已补齐[双语矩阵](integration.md#十二项验收对照--acceptance-matrix)，逐项关联版本、样本、封存与缺口。R1 将共同窗口计入了第 12 项的完成条件，R2 按议题原文修正了范围。
- **B1 accepted.** The reviewed HEAD lacked itemized evidence. The [bilingual matrix](integration.md#十二项验收对照--acceptance-matrix) records the version, sample, seal and gap for all 12 items. R1 treated the shared window as part of item 12. R2 corrected the scope against the issue.
- **C1 采纳。** `508c30d252945002c58315843e2eff153be23081` 将容量截停判为 REJECTED，将证据或恢复截停判为 UNKNOWN，保留原因。I 定向 10/10，禁目标和裁判后原始 4/4 回执仍逐字节一致，保留实跑分母与封存。[修订回执](revision.md)
- **C1 accepted.** `508c30d252945002c58315843e2eff153be23081` resolves capacity stops to REJECTED and evidence or recovery stops to UNKNOWN, with reasons retained. The focused I suite passed 10/10. All four original reports matched byte-for-byte with targets and judges disabled. The run denominators and seals are preserved. [Revision receipt](revision.md)

## 实施复核 R2 / Implementation review R2

2026-12-13 · **CHANGES_REQUIRED** · `32045c0e5141de7785f28dac90879cfc98476e0a` → `main@37ad9a471aee553cfa63c15c96bdca5e914712d0`

- 独立复核查阅工作流、议题与 #145 补充、差异清单、本记录、组合及 R1 修订回执、`report.ts`、`runner.ts` 第 360–529 行、`config.ts` 第 17–105 行和新增测试，并检索双语操作手册。R2 确认 C1 解决及 B1 的 12 项内容齐备。复核未执行命令，未独立复算 TAP 或报告摘要，未访问私有封存、NAS 或托管 CI。
- Independent R2 read the workflow, issue and #145 addendum, diff inventory, this packet, integration and R1 revision receipts, `report.ts`, `runner.ts` lines 360–529, `config.ts` lines 17–105 and the new tests. It searched both operator guides. R2 confirmed C1 was resolved and B1 supplied all 12 items. The reviewer ran no commands and did not independently verify TAP or report digests, private archives, NAS, or hosted CI.
- **D1 采纳。** 修正验收表的分隔行为六列。记录本次整表经 Markdown 表格解析为六列表头和十二条六列数据行。
- **D1 accepted.** The acceptance table delimiter now matches the six-column header. Markdown table parsing recognizes the six-column header and all twelve six-cell rows.
- **D2 采纳。** 第 12 项的交付状态为 MET，证据覆盖三臂配置与回读，以及 LongMemEval 接入、隔离和评分预检。原三臂实跑状态保留 INCOMPLETE。#125 复核 ProkBot 容量与非审批角色上限、Secretary ENVIRONMENT 投影与导入阻断，校准并选择共同窗口。#8 冻结并执行正式批。[议题范围](https://github.com/ExplodeCode6324/secretary-benchmark/issues/7)
- **D2 accepted.** Item 12 is MET for delivery of three-arm configuration and readback, LongMemEval ingestion and isolation, and scorer preflight. The original three-arm run remains INCOMPLETE. #125 rechecks ProkBot overruns and non-review output caps and Secretary ENVIRONMENT projection and blocked ingestion, then calibrates and selects the shared window. #8 freezes and executes the formal batch. [Issue scope](https://github.com/ExplodeCode6324/secretary-benchmark/issues/7)
- **非阻塞建议。** `report.ts` 截停分支读取首个角色的窗口。对受支持的三臂实验 32768/64000/100000 和原生配置调用现有 `runner.profile()`，12/12 均以 Main 为首、臂内各角色同窗。原生配置的 Secretary、pi、ProkBot 分别为 1000000、1000000、32768。本次仅生成配置，未启动原生目标或验证可行性。
- **Nonblocking observation.** The stop branch in `report.ts` reads the first role's window. Generating all three experimental windows 32768/64000/100000 and native profiles for each arm through `runner.profile()` found Main first and one declared window per arm in 12/12 profiles. Native Secretary, pi and ProkBot were 1000000, 1000000 and 32768 respectively. This check generated profiles only. Native execution and feasibility rely on the original preflight.

## 实施复核 R3 / Implementation review R3

2026-12-13 · **PASS_PENDING_CI** · `2b9a17677f05642dbd0d3603dbe99859f67cca0d` → `main@37ad9a471aee553cfa63c15c96bdca5e914712d0`

- R3 核查工作流、#7 正文与 #145 补充、差异清单、组合回执、本记录、索引、英文手册前 56 行及中文对应段落。确认 D1 的验收矩阵为六列、十二行，D2 的第 12 项预检交付为 MET，三臂实跑仍为 INCOMPLETE。共同窗口由 #125 选择，正式批次由 #8 执行。C1 沿用 R2 结论。
- R3 read the workflow, issue and #145 addendum, diff inventory, integration receipt, this packet, index, the first 56 lines of the English guide and corresponding sections of the Chinese guide. It confirmed the six-column, twelve-row matrix for D1 and the MET preflight delivery for item 12 under D2. The three-arm run remains INCOMPLETE. #125 owns shared-window selection and #8 owns formal execution. C1 retains the R2 disposition.
- R3 未执行 Git、文档检查或测试，采用调度方的准确 HEAD 与工作树核验，按差异清单检查相关文件。未重查代码和测试、逐句对读双语手册、访问私有封存或 NAS、核验托管 CI。
- R3 ran no Git, documentation or test commands. It used the scheduler’s verified HEAD and worktree status and inspected the files listed in the diff inventory. It did not re-review code or tests, compare both guides line by line, access private archives or NAS, or verify hosted CI.
- 候选可交 Master 终审。托管 CI 尚未创建，等待终审。CI 通过后，按届时的准确 HEAD 另行申请合并授权。本次状态登记提交的准确 HEAD 复核结论附于本地独立复核回执，无需再次提交状态记录。
- The candidate is ready for Master’s final review. Hosted CI has yet to be created and awaits that review. After CI passes, request separate merge authorization for the exact candidate HEAD. The local independent review receipt will carry the exact-HEAD disposition for this status-only commit without a further status commit.

## 状态 / Status

| 事项 / Gate | 回执 / Receipt |
| --- | --- |
| 计划独立复核 / Independent plan review | R2 PASS · `21f66201fe52c070e299d0ec04f44dcd3f2930a8` |
| 组合验证与调度验收 / Integration and scheduler acceptance | [Integration](integration.md) |
| 封存、读回与恢复 / Archive, read-back and restore | [VERIFIED_PRIVATE_ARCHIVE](archive.md) · 23/23 封存复核，4/4 报告复算 / 23/23 seals verified, 4/4 reports replayed |
| 候选独立代码复核 / Independent candidate review | R3 PASS_PENDING_CI · `2b9a17677f05642dbd0d3603dbe99859f67cca0d` · D1/D2 已解决，可交 Master 终审 / D1/D2 resolved, ready for Master’s final review |
| 托管 CI / Hosted CI | 尚未创建，待 Master 终审 / Not created, awaiting Master’s final review |
| Master 终审 / Master's final review | 待登记 / Pending |
| 准确提交合并授权 / Exact-commit merge authorization | 待托管 CI 通过后另行申请 / Separate authorization after hosted CI passes |
| 合并 / Merge | 待登记 / Pending |
| 合并后 CI / Post-merge CI | 待登记 / Pending |
| Issue 关闭 / Issue closure | 待登记 / Pending |
