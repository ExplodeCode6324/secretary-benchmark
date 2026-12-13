# #7 H · 历史测量复算 / Historical replay

[计划](../../fix_20261213_issue7_measurement.md) · [Plan](../../fix_20261213_issue7_measurement.en.md) · [Reader](../../../../test_case/online/benchmark/measurement/v3/history/index.ts) · [Tests](../../../../test_case/offline/benchmark/measurement-v3-h.test.ts)

2026-12-13 · `7826233db82a974ebc542053007ebc3fcb8e363f` · Node 22.22.0 · Python 3.9.6

## 证据范围 / Evidence

- 只读核对 #122 私有 NAS 回执中的源包及清单 SHA-256。源包共 450,004 个成员，421,556 个文件，逐一校验路径、类型、文件长度和 SHA-256，核对 246 份相关 v2 封存。历史分析只读所选源 run，其他根只做成员校验。主执行与补跑根分别 175,624、8,465 个成员。首轮中断有 15 臂封存，第 16 臂传输回执为 `OWNED_STOP`，未计入成绩。四次评分准入失败均保留 32/36 与 365 成员。主基线、infra-only、补跑评分分别 9,054、1,224、703 个成员。独立核对旧 B/C 目录 147/147 文件与 NAS 清单一致。
- The source archive and manifest matched the private #122 NAS receipt. All 450,004 entries were checked, including sizes and SHA-256 for 421,556 files. Analysis selected three run roots and verified 246 v2 seals. Main and backfill execution seals covered 175,624 and 8,465 files. Attempt one sealed 15 runs before the run 16 transport receipt recorded `OWNED_STOP`. It contributed no scores. Four rejected qualifications retained 32/36 checks and 365 members each. Baseline, infra-only and backfill grade seals covered 9,054, 1,224 and 703 members. All 147 B/C files matched the separate NAS manifest.
- D2 保留 10 份脚本回执，包括两个首错、早期修订和最后三臂。按本轮清单逐件校验。旧测试删除临时运行根，未找到历史完整成员封存，逐请求 usage 为 UNKNOWN。最后三臂 Secretary、pi、ProkBot 的请求数为 10、10、20，前两者窗口 1,000,000，后者 32,768、摘要 24,000。早期不同配置单列。pi 脚本另有轮换后真实请求，不能填补旧 C16 缺口。
- D2 has ten locally hashed scripted receipts including two first failures, prior revisions and three final arms. The tests removed temporary roots. No original full member seal or per-call usage was recovered. Final Secretary, pi and ProkBot receipts recorded 10, 10 and 20 calls. The first two used 1,000,000 and ProkBot used 32,768 with a 24,000 summary threshold. Older configurations remain separate. A scripted pi request after rotation does not fill the historical C16 gap.

## E2 核对 / Reconciliation

| 观察 / Observations | PASS | FAIL | INFRA | NOT_TESTED | UNADAPTED | UNRESOLVED |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 基线 / Baseline | 404 | 285 | 49 | 54 | 3 | 15 |
| Secretary | 222 | 154 | 8 | 12 | 3 | 6 |
| pi | 221 | 158 | 2 | 15 | 0 | 9 |
| 整合 / Integrated | 443 | 312 | 10 | 27 | 3 | 15 |

- 核对执行与计划摘要、版本、评分器身份、prior、run、arm、repeat、观察键。分支 798 行中非 INFRA 的 749 行 JSON 逐字节不变，12 个跨分支观察独立保留。49 条补评转为 24 PASS、15 FAIL、10 INFRA。原错误为 37 传输、4 非 JSON、4 atomic 格式、4 C2 分歧，余下分别 0、1、6、3。CP-R03-002-Q2 的 Secretary R1 转 PASS，R2/R3 分歧仍存。原 6 臂 declared_input 断点符合现有 ENVIRONMENT 映射，补跑 27 行替换为 15 PASS、12 FAIL。整合 810 行中可按 PASS/FAIL 统计 755 行，保留旧判定口径和原始动作证据。
- Checked execution and plan hashes, scorer identity, versions, prior grades and run/arm/repeat/observation keys. All 749 inherited non-INFRA branch rows matched byte-for-byte after JSON serialization. The 12 cross observations remain separate from 798 branch rows. Of 49 reviewed failures, 24 passed, 15 failed and 10 remained INFRA. Transport, non-JSON, atomic format and C2 disagreement counts changed from 37/4/4/4 to 0/1/6/3. Secretary CP-R03-002-Q2 R1 passed review while R2/R3 still disagreed. The six failed declared_input routes now map to ENVIRONMENT. Backfill replaced 27 rows with 15 PASS and 12 FAIL. Historical classifications and host evidence remain separate. 755 of 810 rows have PASS/FAIL verdicts.

| 剩余缺测 / Missing | 输入 / Kind | 行数 / Rows |
| --- | --- | ---: |
| Secretary CLAIMED | input | 8 + 4 |
| pi turn timeout | input | 4 |
| pi model error 502 | probe | 3 |
| pi model error 429 | input | 4 + 4 |

私有 `missing[]` 逐项列出 27 个键、断点和原因。六臂均停在 user_message，按现有 v2 适配静态核对无未知映射。两个 CLAIMED 臂末尾连续 429，502 为 pi 返回的错误，其末次上游回执无状态码。保留原始原因，不推断因果。新适配实投由 G 与 I 核对。

The private `missing[]` table includes each of the 27 keys, interruption points and causes. All six stopped at user_message and matched current v2 route handling. Both CLAIMED runs ended with repeated 429s. The pi 502 is an adapter error with no final upstream status. These observations do not establish causality. G and I verify new routing and delivery separately.

## 请求与维护 / Requests and maintenance

| 整合后 / Integrated | Secretary | pi |
| --- | ---: | ---: |
| 完成臂 / Completed | 106/108 | 104/108 |
| 有请求及最终快照 / Wire and final snapshots | 108/108 | 108/108 |
| 可用 prompt 与缓存 / Prompt and cache usage | 4,825/4,851 | 4,560/4,662 |
| 峰值 prompt / 窗口占比 / Peak and share | 110,319 / 11.0319% | 100,171 / 10.0171% |
| 原生估算 / Native estimate coverage | 4,765/4,851 | 0/4,662 |
| 最终停等 / Parked at cutoff | 84/108 | UNKNOWN |
| 进程更换成功 / Observed restart PASS | 8 | 9 |
| 显式退出 / Explicit context exit | 11 UNADAPTED | 12 PASS |

- 每臂均以回读的 1,000,000 为占比分母。传输 usage 来自完整 HTTP 200 响应，prompt 已含 cached。动态请求无固定计划数，另存被替换六臂的 166 次请求。Secretary 使用旧版 journal 与对象，按唯一请求字节摘要匹配 model.payload 和 context，原生估算峰值 369,902，方法为 UTF-8 字节上界。MAIN 3,850、COMPACTION 910、TASK 5，匹配项有效窗口均为 1,000,000，另有 86 次重复字节未作调用关联。pi 仅有传输占用与目录窗口，辅助角色、原生预算和两组 cache write 均未知。
- Both arms reported a 1,000,000 context window. Peaks use complete HTTP 200 responses and prompt includes cached tokens. Dynamic call counts have no planned denominator. Another 166 calls remain with superseded runs. Secretary v2 journal and object records matched unique request bytes to model.payload and context. The native UTF-8 byte upper estimate peaked at 369,902. MAIN 3,850, COMPACTION 910 and TASK 5 matched an effective window of 1,000,000. Another 86 calls had ambiguous duplicate bytes. pi has wire usage and catalog capacity only. Its helper roles and native budgets, and cache writes for both arms, remain unknown.
- Secretary 摘要提交 167/218、提取成功 108/167，余 51、59 个 FAILED 作业仍有下次重试时间。475 个停等活动中 authorization 470、task 5。旧版 journal 未观测到 context.compacted；pi 的 108 臂会话文件均未见 compaction 条目，1,261 个 curated 变化信号没有完整开始分母。边界时 Secretary 的 11 个 PRESENT 和 pi 的 12 个 UNRESOLVED 都不能证明后续真实请求已自然退出。混合完成率、审批量与缓存差异不作因果解释。
- Secretary committed 167/218 working memory summaries and succeeded on 108/167 extraction jobs. The 51 and 59 FAILED jobs still had scheduled retries. Parked activities comprised 470 authorization and five task records. No context.compacted event was observed in the old journals, and no compaction entry appeared across 108 pi session sets. There is no full start denominator for 1,261 pi curated-file signals. Neither 11 Secretary PRESENT nor 12 pi UNRESOLVED boundary snapshots prove natural exit on later requests. Mixed completion, approval volume and caching support no causal inference.
- Secretary 669 个 memory_search、473 个 memory_read 结果中，只有 12 个非空 readLog 切片能关联已记录的来源事件（10 输入、2 消息），覆盖 7 臂。旧适配器的 70/38 个来源关联信号与之分列。pi 274 个 memory_search、173 个 session_search 关联信号不证明原件读。是否必须回源、是否语义使用均 UNRESOLVED。
- Among 669 Secretary memory_search and 473 memory_read results, 12 nonempty readLog slices matched source events across seven runs (10 inputs, two messages). The old adapter reported 70/38 attribution signals separately. The 274 pi memory_search and 173 session_search associations do not establish original reads. Cold dependence and semantic use remain UNRESOLVED.

## 验证 / Verification

```sh
npm run check
node --import tsx --test test_case/offline/benchmark/measurement-v3-h.test.ts
BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1 node --import tsx "$PRIVATE_HISTORY_DRIVER"
git diff --cached --check
```

私有驱动从 H 的私有配置读取 `HistoryManifests`，调用同步 `analyzeHistory(manifests)`，核对 `verified`，全文只写私有目录。Python 3 标准库只读 tar.gz。所有路径为仓库相对路径，位于独立设施。临时驱动仅为接线前验证，CLI 由 I 复验。初版汇总作业状态覆盖评分状态，TS2783 后拆为 `jobStates` 与 `states`。检查及定向测试 3/3 通过。两次实包执行的封存、首错、评分、缺测及逐臂请求记录一致。最终 `SHA256(JSON.stringify(summary))` 为 `70d4de84e507805c456e45c47acb165efb50c04af487ead3eb7892885d79e531`。新模型和裁判调用、正式能力复测均 NOT_TESTED。

The private driver reads `HistoryManifests`, calls synchronous `analyzeHistory(manifests)`, checks `verified` and writes records privately. Inputs are repository-relative paths under isolated benchmark storage. Python 3 standard library reads tar.gz without extraction. I verifies CLI integration separately. TS2783 exposed a collision between job and score states in the first summary. They now use `jobStates` and `states`. Type checking and all three focused tests passed. Two archive executions agreed on seals, first failure, grades, missing rows and per-run requests. The final summary digest is above. New provider calls, judge calls and formal capability retesting remain NOT_TESTED.
