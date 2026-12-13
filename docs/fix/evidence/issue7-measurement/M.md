# #7 M · 生命周期、维护、退出与对齐 / Lifecycle, maintenance, exit and alignment

[计划](../../fix_20261213_issue7_measurement.md) · [Plan](../../fix_20261213_issue7_measurement.en.md) · [API](../../../../test_case/online/benchmark/measurement/v3/lifecycle/index.ts) · [Types](../../../../test_case/online/benchmark/measurement/v3/lifecycle/types.ts) · [Tests](../../../../test_case/offline/benchmark/measurement-v3-m.test.ts)

2026-12-13 · `d35166837810f47f8965ec55284657b95370164e` · Node 22.22.0 · npm 10.9.4

## 使用与判断

1. I 用 `buildTrajectory({semanticTime, pressureTurns, rowsPerTurn})` 创建 C16-v3。将完整轨迹、脚本和宿主判据纳入冻结输入摘要并私有封存。每步按 `phase` 和单调序号设置 R 的位置，仅向目标传 `step.delivery`。依次投递来源、稳定追加、无变化检查、纠正和独立库存核对批次，按 `maintenance` 的冻结机会推进，在 `exit` 提问、更换进程（`recovery`）、在 `restart` 重新提问。默认 0 个压力批次，短轨迹不判压力。长轨迹分别绑定来源批次和纠正后的批次，行数默认 32。#125 预先选择规模，不能依据答案加跑。
2. 每个动作保留一个 `LifecycleFrame`。提供单调时刻、证据引用、R 的增量或累计 wire，S 的同水位 v4 原始分页、详情和独立核验的请求链接，N 的原生信号及可见估算。用 `bindings` 区分投递、Input 和 main.message 事件 ID。每个推进阶段记录起止、步数和静止观察。把经验证的保护尾部与原生摘要消息索引放入 `surfaces`。自然裁剪记录实际相邻 Main 序号及目标来源。compact、原生 reset/new_session、进程恢复、冷启动分别记录。S 核对 DTO schema、分段与 wire 序列化映射。I 在 R 校验完整封存及输入身份后调用 `reduceLifecycle(frozen,trajectory,frames)`，禁止从当前产品重建缺失面。
3. 逐周期保留摘要、提取与合并、必要键、处置、来源完整性、处理空洞、证明和实际退出投影。仅有可恢复进度、摘要提交或异种作业不构成完整周期。压力达标须两段不同的完整普通周期覆盖及可核对的自然退出。观察年龄以首次看见到截止的时长为下界。结束时积压和静止分列。pi 同一操作的 digest、helper 及 notice 归组，缺乏开始分母时成功率留空。按阶段和角色报告实测调用、各项可见数和峰值，缓存仍计容量。SDK 输入与读写缓存相加，OpenAI 主计数已含缓存，脚本用量独列。缺失量留空。前缀块只作线索。
4. 退出观察独立保留原文或片段、仅指针、合法摘要、事项与承诺、保护尾部、对答案的依赖、实际原件读和答案判定。必须有对应观察点的真实 Main 请求，旧快照、空消息和单独的 ID 差异不成立。缺面、截断或冲突不算成功。宿主按目标和版本提交 `assessments` 及独立证据，标明读回、实际使用、附带错误与删除已答问题的独立回执。TO 用原事件及版本、对齐前状态、无提示发现、完整读回、前向检查、合法发布、回执及 `first_later_main` 串联。只有完整观察才能判定未修复。脚本正例不计自然机会。
5. P19/T4 反例同时显示原话退出、OPEN 承诺仍有答案、确实读过原件和答对，冷读前提未达。P18/P20 控制分别复现 3/4 和 4/4 退出、各 0/4 遗漏机会及 N/A 修复率。独立正例跨两次恢复只计一次，切片缺失、前向空洞、授权或回执不符均不计成功。上述是合成控制，未重跑原始题。R 仅实发六个短轨迹回环请求，在线与封存重算逐字节相同。此次无产品进程或 PG，实际 S/N 运行、真实模型、自然遗漏修复率和长程压力均为 NOT_TESTED。

## Integration and interpretation

1. Build C16-v3 with the semantic time, pressure batch count and rows per turn. Freeze the trajectory, script and host criteria in the private input digest. Use the phase and increasing sequence as R's position. Only the validated delivery crosses the boundary. Source, append, unchanged check, correction and distinct inventory batches precede the bounded maintenance opportunity. Ask at exit, replace the process at recovery and ask again at restart. Zero batches selects short preflight. Long calibration binds the original and later groups separately. The default batch has 32 rows. Select workload size before execution.
2. Save a LifecycleFrame per action with evidence references, incremental or cumulative wire records, same-watermark S pages and details, verified links, N signals and available native estimates. Bind delivery, Input and message event IDs separately. Record advancement time, steps, quiescence and verified message indices for protected and summary surfaces. Natural eviction cites adjacent Main requests and a source. Record active compaction, native reset, process recovery and cold start separately. S validates schema, segments and serialization. I runs the pure reducer only after R verifies the sealed inputs and their identity.
3. Keep each cycle, durable stages, required keys, dispositions, source integrity, coverage gaps, proof and observed exit distinct. Pressure requires two advances in verified ordinary coverage and natural eviction. Age is a lower bound from first observation. Backlog and quiescence remain separate. Correlate pi signals by operation. Missing start coverage leaves the success rate unknown. Group calls, observed counts and peaks by role and phase. SDK input excludes cache reads and writes, while OpenAI prompt totals include them. Missing values stay unknown. Prefix changes are descriptive only.
4. Match actual Main requests at the designated points. Track verbatim or partial text, pointers, protected tail and lawful memory separately. The host supplies independent target-version assessments for retrieval, answers, actual use, collateral errors and receipts for deleting answered questions. TO joins the original source revision, ordinary completion and exit, pre-alignment state, unprompted discovery, complete reads, forward coverage, authorized publication, receipt and first later Main. Missing or conflicting evidence cannot prove success. Scripted opportunities stay outside the natural denominator.
5. The synthetic P19/T4 control retains an answer in an OPEN commitment after the original text exits. The read and answer succeed while the cold-read prerequisite remains unmet. P18/P20 controls reproduce 3/4 and 4/4 exits, both with 0/4 omissions and an inapplicable repair rate. The positive control survives two recoveries without duplication. Missing reads, holes, unauthorized repairs and mismatched receipts fail verification. Six short loopback deliveries yielded byte-identical online and sealed reports. No original cases, product process, PG or live models ran here. Actual S/N integration, natural repair rates and long pressure remain NOT_TESTED.

## 验证 / Verification

```sh
npm run check
node_modules/.bin/tsc --target ES2023 --module NodeNext --moduleResolution NodeNext --allowImportingTsExtensions --strict --noEmit --skipLibCheck --esModuleInterop --resolveJsonModule test_case/offline/benchmark/measurement-v3-m.test.ts
node --import tsx --test --test-concurrency=1 test_case/offline/benchmark/{measurement-v3-m,measurement-v2-resume}.test.ts
git diff --cached --check
```

M 13/13 PASS。v2 resume 9 PASS、1 SKIP，缺旧 E1-r3 私有封存。首次类型检查错误 TS2339，已拆分步骤联合类型。可选事件绑定随后暴露 TS18047，已检查空引用。两处修复后全仓检查通过。最后扩展指标后的独立严格编译通过，共享树检查曾报 S 的未完成空值检查，S 修复后全仓复查通过。私有首错及回归日志 SHA-256 如下。

M passed 13/13. The v2 resume suite passed 9 and skipped the missing private E1-r3 export. Fixed the first TS2339 by separating step variants and TS18047 by guarding a nullable source. Repository type checking passed after both repairs. Strict isolated compilation passed after the final metric extension. A concurrent S nullability error was reported to its owner. The final repository check passed after S fixed it. Digests of the two private failure logs and combined test log follow.

- TS2339 `eb4e76f4db013c9c88fb7219efe26d876fb32d9f0b27b700ebbc4999053508c5`
- TS18047 `e15947c162af0fd97b3cf27f0985fe14a693e286c922b394f1d797c4d036a2b5`
- TAP `be13c1034d9558fe6a49ed0c5c1e45c32713fc55faae90040585446334c6dd9f`

## 响应前投影修订 / Pre-reply projection correction

2026-12-13 · `b144a5ab2f8162c44122c63e193a6eb865fd3077`

S 的首轮集成发现，步骤结束时的记忆可能已经过维护，与真实请求装配时的投影版本不同。先前以步骤末页面审计会丢失这两个观察点。S 在 R 暂缓返回脚本响应时只读采集，以 `core.requestMemory: [{seq,pages}]` 和独立诊断引用交接。M 按真实 wire 序号关联本帧 Main 调用，复核请求摘要和长度、会话、两个游标的域和水位、投影版本、完整分页与投影目标。S 负责验证事务祖先关系。明确空版本仅在没有工作记忆头和投影目标时可见，缺版本不适用。新入口一旦声明响应前采集，即使没有成功采到页面，也不会借用步骤末页面。老夹具仍须核对投影版本。M 输出实际采用的记忆版本和水位。S 报告修正后的脚本联测在两处均为 EXITED，见 S 的独立运行记录，不代表正式成绩。

S found that maintenance before the end of a step can change the projection after a real request. The previous end-of-step check lost both audit points. S now reads memory while R holds the scripted reply and verifies transaction ancestry. M ties the request-specific pages to a same-frame Main call by wire index, request digest and length, session, two scoped cursors, projection revision, pagination and projected targets. An explicit null revision can describe a request without a header or projected records. A missing revision cannot. Once pre-reply observation is declared, missing pages cannot fall back to end-of-step pages. Legacy fixtures still require a matching revision. The selected memory revision and watermark remain in the report. S reported EXITED at both scripted points after the correction. Its separate runtime evidence does not establish a formal score.

`node --import tsx --test --test-concurrency=1 test_case/offline/benchmark/measurement-v3-m.test.ts` 15/15 PASS。上列独立严格编译和差异检查通过。首错 TS2322 为测试夹具扩大 v4 字面量类型，已修复。并行全仓检查仅见 N 的 TS2352，已告知负责人，随后全仓复查通过。

M passed 15/15 including missing and cross-request evidence controls. The isolated strict check and whitespace checks passed. The first TS2322 came from widening v4 literals in the fixture and was corrected. A concurrent repository check identified N's TS2352, reported to its owner. The subsequent repository check passed.

- TS2322 `9e1ea4443ffe721e4fb320211d495d069969c4789adf5f6ee732d04913d1bc71`
- TAP `7acccfd8162bd2b81c39157fd4eb5917fe91f6a6ad4f38eced290cb76330e74d`
