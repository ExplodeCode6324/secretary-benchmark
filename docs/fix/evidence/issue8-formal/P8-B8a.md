# P8 B8a · 重试资格与停域核验 / Retry eligibility and shutdown checks

[中文计划](../../fix_20261215_issue8_formal.md) · [English plan](../../fix_20261215_issue8_formal.en.md) · [P7](P7-isolation.md) · [Tests](../../../../test_case/offline/benchmark/measurement-formal-isolation.test.ts)

2026-12-15 HKT · `FIXTURE_ONLY` · macOS arm64 · Node 22.22.0 · npm 10.9.4 · `codex/issue8-p8-isolation` → `main`

| 位置 / Revision | SHA |
| --- | --- |
| 计划记录 / Plan record | `6578ba5eed18cc5b40b07573b4d9ec7fd708f2be` |
| 实现与测试 / Implementation and tests | `4a24b74d48c672566cf8d57338acf625c4fae48f` |
| 既有 SUT v3 / Existing SUT v3 | `6bdadd114f67d3af1aee37414e048da6bf2cb7a1` |

## 判据 / Decision rules

- `formal/journal.ts` 在内存中保留独立摘要校验结果，封存格式不变。`host/isolation.ts` 对照冻结排程、H2 成员顺序、失败动作和首错，核对原生与诊断水位、调用、预算、输入、owner 和未决 ID。只读重算资格。仅在原生与诊断均可证明未决或在途、失败原因及摘要一致、无额外活动且最后原生读回未变时记录 `INELIGIBLE`。此时列出未产生的成员，保留 RETRY 阻断和空 retry。不会把其他请求计作未发。
- 已获资格后，仅在已封证据能证明截止或计时拒绝时记录 `WAIT_REFUSED` 或 `LAUNCH_REFUSED`。缺证与冲突分别阻断。完整失败重试须核唯一原生启动、+5000 ms 边界、预算、作业、来源和输入。`host/recovery.ts` 另核此前成功恢复，包括启动计时和请求关联。
- FINAL_NATIVE 逐次检查停域前读回、紧邻的 termination、进程状态、所有权与水位。失败动作有结果时核原生 after，无结果时核本步初读。EFFECTS 分开核模拟账本及原生操作、授权，按序号及 ID 摘要列明问题。窗口、批次及导出重建使用同一失败摘要，保留 `contained` 双重检查和诊断父批验证顺序。
- R2 历史结论仍为默认拒绝。Master 随后单独批准 B8b 第 4 项，仅限新版本、新域、全部条件可证的内建工作区首次创建。B8a 仍拒绝 APPLIED 文件。B8b 增加失败后的原生采集成员时，须同步调整 UNKNOWN 后允许出现的只读来源、停机关联和冻结版本。Tx1141 和 W01–07 原判不变。

The journal tracks independent digest verification in memory without changing seal bytes. Isolation replay checks the frozen schedule, ordered H2 records, failed action and first error, native and diagnostic watermarks, calls, budget, input, owner and unresolved IDs. Only corroborated in-flight or unresolved work with a matching failure reason and digest, no extra activity and an unchanged final read proves `INELIGIBLE`. Later records are marked as never produced. RETRY still blocks, retry remains null and other traffic retains its own accounting.

After eligibility passes, `WAIT_REFUSED` and `LAUNCH_REFUSED` require sealed clock or deadline evidence. Missing or conflicting records block separately. Fully evidenced failed retries retain the single actual start, +5000 ms boundary, budget, job, source and input checks. Earlier successful recoveries receive an independent audit of timing and request bindings.

FINAL_NATIVE compares each final read to its adjacent termination, process state, owner and watermark. A quarantined action must match its result's after state or, in the absence of a result, its own initial observation. EFFECTS checks the simulated ledger separately from individual operations and authorizations. Findings use ordinals and hashed IDs. Window, campaign and bundle failures share a summary. The dual containment gate and diagnostic parent check remain in place.

R2 recorded the default refusal. Master subsequently approved B8b item 4 separately for fully evidenced first creation in a new built-in workspace under new frozen rules. B8a still rejects APPLIED files. When B8b adds native records after failure, update the allowed read-only sources after UNKNOWN, shutdown associations and frozen version together. Tx1141 and W01–07 retain their original verdicts.

## 构建与证据 / Build and evidence

独立空 HOME 与 TMPDIR，清空继承环境，仅提供命令路径和离线设置。临时 H2 夹具在独立目录内构建、重新封存、导出与复验，结束后清理。

Each invocation used a clean environment with a separate empty HOME and TMPDIR, command path and offline settings. Tests built, resealed, exported and verified disposable H2 fixtures and removed their own test directories.

```sh
export BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1
export npm_config_offline=true npm_config_update_notifier=false
node --import tsx --test --test-concurrency=1 test_case/offline/benchmark/measurement-formal-{isolation,capacity,h6-fault,secretary-recovery,p4}.test.ts
npm run check
git diff --check
```

| 检查 / Check | 结果 / Result |
| --- | --- |
| isolation | 12/12 PASS |
| capacity | 6/8 PASS, 2 SKIP (`V3_PRIVATE_PACK`, `ISSUE8_W02_ROOT`) |
| h6-fault, secretary-recovery, p4 | 2/2, 3/3, 8/8 PASS |
| 合计 / Total | 31 PASS, 0 FAIL, 2 SKIP, exit 0 |
| TypeScript, diff | exit 0 |

首轮 isolation 7/8，退出 1。缺少重试后的 effects 时读者误用前一次观察。已要求每份快照匹配同一步、同阶段且顺序正确的效果记录。扩展后 10/11，退出 1，嵌套记录重复列出同一停域问题，已改为每次停域截取一次明细。夹具类型检查首错 TS2345，退出 2，已修正混合操作数组类型。新增成功恢复用例首次退出 1，夹具漏填 freeze 和 checkpoint 水位导致 `ACTIONS/FORMAL_SECRETARY_FRAME`，已补齐。上述变异与正例均已复测通过。

Initial isolation run 7/8, exit 1. An earlier effects record masked a missing post-retry observation. Every snapshot now requires its own ordered effects record in the same step and phase. Expanded run 10/11, exit 1. Nested reporting repeated one shutdown issue. Each shutdown now collects its findings once. The fixture type check first failed with TS2345, exit 2, corrected by typing the mixed operation list. The first successful-recovery fixture lacked the freeze and checkpoint watermark and failed with `ACTIONS/FORMAL_SECRETARY_FRAME`, exit 1. The corrected fixture and all regressions passed.

六组夹具比较原始 H2、`exportFormal` 副本和双禁 `verifyFormal` 重建的 `measure`、失败摘要、首错、动作、预留和封存摘要。拒绝后没有新增派发、预留、启动或后继。四项未决与 APPLIED 文件均逐笔可见，重排不影响定位。另测在途、伪拒绝、缺失、重复、错序、迟到及停域漂移，+3711 和 +5000 ms 可证实启，+5001 ms 阻断。正常成功恢复和此前成功后本次拒绝均有独立封存正例。

Six fixtures compared source H2, `exportFormal` copies and dual-disabled `verifyFormal` reconstruction across `measure`, failure summaries, first errors, action and reservation histories and seal digests. Refusal added zero dispatches, reservations, launches or successors. All four unresolved operations and the APPLIED file remained individually visible after reordering. Mutations covered active work, false refusal, gaps, duplicates, order, late activity and shutdown drift. Actual starts at +3711 and +5000 ms passed. +5001 ms blocked. Sealed positives covered successful recovery and a subsequent refused attempt after an earlier success.

**NOT_TESTED** · 私有题包、历史 W02/W06/W07、真实控制器及整批 CLI 导出重建、原生故障、PG、Lima、真实模型和裁判、Linux 与 CI。B8b 原生证明和 I8 集成另验。

Private pack, historical W02/W06/W07, actual controllers and full CLI batch export/rebuild, native faults, PG, Lima, live models and judges, Linux and CI. B8b native proof and I8 integration remain separate.
