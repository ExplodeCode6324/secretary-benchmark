# P7 · I7 集成 / Integration

[方案](../../fix_20261214_issue8_formal.md) · [Plan](../../fix_20261214_issue8_formal.en.md) · [运行手册](../../../formal.md) · [Guide](../../../formal.en.md)

## 执行锁 / Execution pins

2026-12-15 HKT · #8 · `codex/issue8-p7-diagnostic` → `main` · Node 22.22.0

本地从 `codex/benchmark8-p7-feedback` 读取 S，固定 v3 的 gitlink、清单、隔离 worker、模板和分支断言。v2 仍为 `873b66f4`，两份递归 Pi 仍为 `16787ad5`。保留旧 S 供已停批次只读。已核对规范远端、本地对象、依赖、七档和原锁差异。P6 CI 仅影响验证安装与说明。跨仓发布前仍需验证从规范远端全新递归检出。原生执行、准确候选复核和 CI 独立记录。

Local v3 gitlink, lock, worker, examples and branch assertion use S on the branch above. v2 and both Pi pins are unchanged. The retired campaigns keep their original S for read-only replay. Canonical remotes, local objects, dependencies, seven tiers and pin changes were checked. The P6 CI adjustment affects validation installation and documentation only. A fresh recursive checkout from canonical remotes remains pending before cross-repository publication. Record native runs, exact candidate review and CI separately.

| 核验 / Check | 固定值 / Pin |
| --- | --- |
| S | `6bdadd114f67d3af1aee37414e048da6bf2cb7a1` |
| `s125-p7-cold` closed | `482f1a05a5c38f221744ce58e119340d71d662b37374fd00d94670d220fca079` |
| configuration | `f919e231360ed1b2ebc0824992dffa671f7f6d8772039e42be6d2f5d56192a10` |
| report · Core digest | `53d40fda30fbb3686241e73490ab0ca9749e7da8213fddf9a3bacb6ffa4c869f` |
| report · raw CLI bytes | `e265d2750372385c218eb5a74ba43c99da069012015aca188f75ce0f5d48a1e8` |

双禁运行 `verifySources()` 和 `capacities(coreRoot)`，后者以新 gitlink 的读取器逐项重算。窗口 128000，峰值 94726，余量 26874，下界 99712。报告摘要按原键序 JSON.stringify，命令行原字节另含换行。仅模拟 FIXTURE_ONLY，无 liveCold 或选窗效力。

With both lanes disabled, `verifySources()` and `capacities(coreRoot)` used the newly pinned reader. The 128000 window had peak 94726, spare 26874 and lower bound 99712. The report digest uses JSON.stringify in original key order. Raw CLI bytes include a newline. This FIXTURE_ONLY run grants neither liveCold nor selection.

## B7 复核与补验 / B7 review and extra coverage

独立本机 Claude Code 审查提供的差异与上下文，未运行测试。以下摘要均为私有回执原字节 SHA-256。Independent local Claude Code reviewed the supplied changes and context without running tests. Digests below cover raw private review receipts.

| 提交 / Commit | 结论 / Result | SHA-256 |
| --- | --- | --- |
| `72ffec21a1291c2fcfb238b50575ed279a5e8975` | PASS_PENDING_CI | `b50a317c80b868dece7db541808c88d44b9632592e837eaabc0ed6b7546b3081` |
| `55bab0eb9652a8232ba80f92143eb8f87937bbcd` | PASS_PENDING_CI | `455d3d0ddb1977a60a7c3ed0005d450539b28f00174b5c5d94fd384fbb6c0e70` |
| `56e4708bacbe359f84ec4955d34487ee1eea9768` | PASS_PENDING_CI 条件已核 / conditions checked | `6cfca7e451acf4c328d098a235b04ddb8e1dd65e62ea20f0197051ca20f3ff27` |

中文手册已含诊断与选择摘要，现双语明示三个接口的字段对应、两条评分路径的截止、冻结缺失和计量状态。依据 [B7 第 6 项](../../fix_20261214_issue8_formal.md)，已执行的机制观察不因之后整臂失败被抹去。`secretary/witness.ts` 经 `framesOf` 只读完整检查点，`mechanismAt` 截止原快照，缺后继证据不得算通过。双禁运行 `node --import tsx --test test_case/offline/benchmark/measurement-formal-failed-witness.test.ts`，1/1。合成页经过真实发布函数，完整回读保留，篡改内容计 UNRESOLVED，未完成帧计 NOT_TESTED，缺快照报 FORMAL_SECRETARY_FRAME。仍无正式整臂凭证。

The Chinese runbook already included diagnostics and the choice digest. Both guides now map the three fields, explain both grading deadlines, missing freezes and meter states. Under [B7 item 6](../../fix_20261214_issue8_formal.en.md), later failure cannot erase an earlier mechanism observation. The publisher reads completed checkpoints via `framesOf` and restricts `mechanismAt` to the original snapshot. The double-disabled test above passed 1/1. Synthetic pages exercise the actual publisher. An intact successor retains its result. Changed content becomes UNRESOLVED, an unfinished checkpoint NOT_TESTED, and a missing snapshot fails with FORMAL_SECRETARY_FRAME. The failed arm receives no completion credit.
