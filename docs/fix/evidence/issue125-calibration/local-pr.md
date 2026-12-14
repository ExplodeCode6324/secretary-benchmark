# #125 G · 窗口校准送审 / Calibration for review

[索引 / Index](../../README.md) · [计划](../../fix_20261213_issue125_prokbot.md) · [Plan](../../fix_20261213_issue125_prokbot.en.md) · [操作](../../../measurement.md) · [Operations](../../../measurement.en.md) · [K 分批配置与回执 / Configs and receipts](K.json) · [#8](https://github.com/ExplodeCode6324/secretary-benchmark/issues/8)

2026-12-14 · `codex/issue125-calibration` (`8e2acce` → `main`). 实验交集为 Secretary、pi 和**预算修订版** ProkBot 在 100,000 窗下的配对轨迹。原版仍无合格共同窗。正式样本、外部生成和评分均为零。文档之后的实际送审 SHA 由复核者登记。

The paired trajectory supports a shared 100,000 experimental window with revised ProkBot only. Stock remains unresolved. No formal samples, external generation or grading. Record the reviewed HEAD separately after these documentation changes.

## 版本和分母 / Versions and denominators

- [E](verification.md) `cf2d8ac` → `e7bb32a`，H `67e85ab`，Core S `6256e38`。按 [原回执](receipts.json) 和 [X3 重算](X3.md) 更正早期 7/4，12 批共 **8 COMPLETE、3 INCOMPLETE、1 INTERRUPTED**。11 个封存批次含 13 样本、194/194 条、473 请求。单列 pi 64k 超窗中断。32k pi 压力不足、原版 ProkBot 32k/64k 超窗，100k 原报告 COMPLETE 仍缺 52/52 上限。原 dev 不完整与切片离线复算并存。
- E corrected the original 7/4 transcription against the receipts and replay. Eleven sealed batches covered 13 samples, 194/194 deliveries and 473 calls. The twelfth was interrupted at pi 64k. Pi at 32k did not reach the pressure target. Stock exceeded 32k and 64k, and lacked all 52 caps at 100k despite report completion. Retain the original incomplete dev report alongside the slice recheck.
- 计划复核 R1 `dc77807` 与 R2 `b28b6b1` 均要求修改，依次补超窗和输入身份、合成与演练合同，R3 `0c2f666` 计划通过至 U。详见双语计划。[X1](X1.md) `77a74ff` 独立加载，37 通过、1 默认跳过，启用后两次各 1/1。[X2](X2.md) `032e633` / `af719ef` 转入 `e7323ca` / `f819110`，66 通过、4 跳过。X3 `9a9b503` → `e4a4010` → `dd60c6c` 修正观察器绑定和请求身份，截至 U 104 通过、5 跳过。[V](V.md) 为 Master 另加，先冻 `f93eb8e`，运行 `f121262`，报告 `58c496e`，105 通过、5 跳过。X3 含 V 共 12 批，封存 6 COMPLETE、4 INCOMPLETE，12 样本、162/162 条、405 请求，另两批 U 只验失败前缀。
- R1 and R2 required overflow and identity checks, then synthesis and rehearsal safeguards. R3 approved the plan through U. V was authorized separately. The sequence above distinguishes X1 loading, X2 replay, X3 wiring and fixes, and V. Test sets overlap. Across X3 including V, ten sealed batches covered 12 samples, 162/162 deliveries and 405 calls. The other two were interrupted U prefixes.
- H2 `af8a32880e876e97a17b12c03e6224f70c68c01c` 仅改 V3 gitlink、锁、来源常量与测试，固定 [Core S2](https://github.com/ExplodeCode6324/Secretary/tree/a0c0bb3886e178d2ad51d3972355ec537acaa987)（Main 工具预算与续读修正），v2 `873b66f` 与两套 pi `16787ad` 未变。仅在批准的远端可取 S2 后发布依赖它的候选。后续 Core 实测驱动 S3–S5 未进入此固定版本。
- H2 changed only the V3 gitlink, lock, source constant and test. The pin includes the Main tool budget and continuation fix. V2 and recursive pi pins are unchanged. Later live drivers S3–S5 are outside this pin. Hold dependent publication until S2 is available on an approved remote.

## H2 · 复测 / Remeasurement

按[手册](../../../measurement.md)逐批运行 `measure-v3`。四批 COMPLETE，六样本，85/85 条，216 次脚本请求。预检或恢复、导出与双禁派发重算逐字节一致。六个原 PG 域及验证副本和恢复库均已停止，检查点、文档与分块摘要一致。各角色输入范围、输出、工具、预留、机会和诊断缺口见 [K](K.json)。

Use the [manual](../../../measurement.en.md) for each batch. Four COMPLETE reports covered six samples and 216 scripted requests. All 85 deliveries verified. Preflight or resume, export and replay with both dispatches disabled agreed byte for byte. Six original PG domains, verification clones and restores stopped with matching checkpoints, documents and chunk digests. K lists role budgets, actual caps, opportunities and missing diagnostics.

| 批 / Run | 结果 / Result |
| --- | --- |
| recovery | 在 1/2 STOPPED，首样本 56 文件无变，仅续未发样本，重复恢复拒绝。两短探各 1 请求，窗口 UNKNOWN。 / Stopped after one sample. Preserved 56 files and continued only unsent work. Duplicate resume rejected. Two one-call probes left both windows unknown. |
| dev | 45 HOST + 问题 46/46，重启另 1/1。117 请求、10 周期，提问时退出 36，最后 42。45 份原件均核。首篇在提问和重启首请求均缺席，检索后 Main #116 实见 512 字符，下一偏移 512。 / Verified all 45 originals. The first left both probes. A hinted search delivered a slice in Main #116. Autonomous search, reading to end and correct use remain untested. The earlier dev assertion fix does not measure a product gain. |
| secretary | 22/22，58 请求，9 周期，4/4 EXITED，压力 MET。两机会各 1 步，158/258 ms，积压均 0。Main 估算峰值 59,746/94,368。 / Two one-step opportunities cleared with no backlog. Peak estimate as shown. No tools invoked on this trajectory. |
| modes | default/strict 各 7/7，20/19 请求，七项权限检查分别可核，strict 保留 WAIT_AUTH。 / Both passed the seven permission observations. Strict still waited for authorization. |

14 次 Main 工具调用均按 ID 核实后续结果，13 次用量校准、1 次回退。未触发早期递归指针故障。未观察对齐。dev 与配对部分维护和召回诊断不可用，dev 还有召回截断，模式样本部分维护诊断不可用。类型检查通过。按 E 测试命令去掉 `n`，62 通过、9 条件跳过，独立 PG 恢复另 1/1。

All fourteen Main tool calls matched subsequent results by ID. Thirteen used observed estimates and one fell back. No nested-pointer reproduction or alignment opportunity. Some maintenance and recall observations were unavailable on dev and paired, with truncated recall on dev. Modes lacked some maintenance diagnostics. Type checking passed. E's targeted command excluding `n` passed 62 with nine gated skips. Independent PG resume passed 1/1 separately.

## #8 · 冻结条件 / Freeze conditions

H2 核对 [X3](X3.md) 四组原封存与新 Secretary 投递表和轨迹摘要，238,957 字节一致。沿用 `dd60c6c` 对照，未重跑原生臂。pi 上限 35/35，5 次压缩。ProkBot 原版 0/55、修订版 55/55，两版均有 7 次压缩、2 次非空提交和 2 处原文退出，但第 2 份事实未在后续 Main 呈现。U 两版第 2 批超窗。V 每版 10×2,000 行、9 次归档并采用，2 次提交均呈现且跨重启保留，原版上限仍缺 45/45。U、V 均不能替换配对结果。分别使用 [X3 设置](X3.json) 与 [V 设置](V.json)。

H2 verified the paired delivery and trajectory hashes across all four X3 seals and the new Secretary run. The 238,957 delivery bytes matched. Controls retain their original build. Pi carried 35/35 caps with five compactions. Stock carried 0/55 and revised 55/55. Both compacted seven times, committed twice and evicted two originals, yet the second fact was absent in later Main calls. U overflowed in batch two on both. In V, nine archived summaries and both new facts reached Main over ten 2,000-row batches, with facts surviving restart. Stock still lacked all 45 caps. Keep U and V separate from the paired trial.

正式跑批前由 #8 确认系统选择、原版或修订版及许可、实际模型和窗口、各角色上限、权限、诊断、停止与处理机会，再独立冻结题包和评分。旧臂缺限、单批超窗、事实未呈现和不同策略需分别报告。不能以脚本推算真实模型成绩或成功率。独立实施复核、CI、发布与合并另记。

Before a formal run, #8 must confirm the selected systems, permitted build, real model and window, per-role limits, permissions, diagnostics and opportunities including stop behavior. Freeze suites and grading separately. Preserve missing caps, single-batch overflow, visibility gaps and policy differences. Scripted evidence cannot establish model quality or success rates. Implementation review, CI, publication and merge remain separate.

## 实施复核 R1 / Implementation review R1

2026-12-14 · Claude Code · `d9ef1451b2c1bf7016f37f5855a2a5d47725ec06` vs `8e2acce` · **PASS_PENDING_CI**。只读复核，未运行测试。覆盖 E/X1/X2/X3/V/K，v3 配置、运行、报告、生命周期、原生观察和恢复、脚本捕获与预算、Secretary 回读、ProkBot 启动和指纹、相关夹具、手册、索引和回执。确认构建隔离、首错锁定、中断前缀限制、重启与退出判据、未知值及报告分层。未独立验证 Core S2–S5 源树一致性或远端可达性。

Read-only review covered configuration, execution, reporting, lifecycle, native observation and recovery, script capture, budgets, Secretary readback, ProkBot startup and fingerprints, related tests, manuals, index and receipts. No tests run by the reviewer. Build separation, first-failure lock, prefix restrictions, restart and exit criteria, unavailable observations and report grouping were accepted. The reviewer could not independently verify Core tree equivalence or remote availability.

- **合并条件 / Merge conditions.** 接受两项。先由 Core 以合并提交保留 S2，再从批准远端核实可取该 gitlink。仍须本仓必需 CI 通过。当前仅本地，未验证远端。 / Preserve S2 in Core history using a merge commit and verify the pin is fetchable from the approved remote before dependent publication. Required CI remains pending.
- **文档 / Documentation.** 已区分 E 历史与 H2，并记录本次结论。[package.json](../../../../package.json) 未定义 `docs:check`，[CI](../../../../.github/workflows/verify.yml) 亦未调用。改用受影响 Markdown 相对文件链接、双语计划/手册与索引回链、四组 JSON 状态与 K 计数、gitlink、`git diff --check` 核验。Core 自身另跑文档检查。 / Marked E as historical and recorded R1. This repository has no docs:check script. Checked local file links, bilingual cross-links, receipt status counts, K totals, the pin and whitespace separately. Core retains its own documentation check.
- **建议 / Follow-up.** 当前生命周期拒绝审批，ProkBot 必需角色无 helper。未来启用前统一配置的 helper 和预算的 approval 16,000 判据。保留每次运行时校验，耗时优化另议。 / Align helper and approval cap handling before enabling lifecycle approval. Keep full runtime validation despite its cost.
- **归属 / Ownership.** #8 按上节独立冻结。#126 保留提示检索、缺诊断、对齐未观察及测试驱动范围。文档追加后的准确 HEAD 另审。 / #8 owns the formal freeze. Carry hinted search, missing diagnostics, unobserved alignment and live-driver limits into #126. Review the amended HEAD separately.
