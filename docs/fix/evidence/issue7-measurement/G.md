# #7 G · 私有题包、路由与评分 / Private package, routes and grading

[计划](../../fix_20261213_issue7_measurement.md) · [Plan](../../fix_20261213_issue7_measurement.en.md) · [API](../../../../test_case/online/benchmark/measurement/v3/grading/index.ts) · [Tests](../../../../test_case/offline/benchmark/measurement-v3-g.test.ts) · [H](H.md)

2026-12-13 · `50381c47d7f7c458836f4304400c3dae94a30a41` · Node 22.22.0

## 接入与边界 / Integration and boundaries

- `compilePrivate(root, {arms?, runIds?})` 从独立设施 `.local/benchmark/<name>/{b2,c2,c3}` 读取 H 已核对的私有副本。B2 v2-r3、C2 v2-c2-r2、C3 v1-c3-r5。以 B2 package 和 C3 final-hashes 固定摘要为根，核对 74 个文件，再复用 v2 compile 和 loadScoringPackage 检查分区、有效来源、资源可见时点、控制题和选择。原始来源和控制题、分支、参考答案、哈希清单均留宿主。将返回的 inputs 和 scorer 纳入 F 冻结。新长轨迹按 M 的独立版本处理。
- Stage H's verified private copy in isolated benchmark storage. The compiler authenticates 74 files from fixed B2 and C3 digests. It reuses v2 compilation and scoring package validation for partitions, effective sources, resource cutoffs, controls and subset selection. Keep package contents and metadata host-side. Include inputs and scorer in the F freeze. M versions new long trajectories separately.
- `routeCases()` 提供 10 种输入及 user_message 的 probe、unscored，共 12 条合成投递。S/N 只接收 Delivery，`mapRoute(arm, delivery)` 复用旧映射。Secretary 保留 MASTER、ENVIRONMENT 和 SCHEDULER，引用沿用带来源的 MASTER。pi 和 ProkBot 的显式来源提示仍是 PROMPT 通道。I 使用 `checkRoutes(arm, deliveries, receipts, canaries)` 核对每步实收 id、sequence、channel、producer、text 和实际首请求 wire，检查未来文本和诱饵。无 receipts 仅检查映射，observed 为 null。私包 timelines 中 bindings 只核对本次工具已返回的超时，禁止重复注入。
- The 12 synthetic deliveries cover ten input routes plus user probes and unscored instructions. Only Delivery crosses the target boundary. Secretary preserves producer and quote semantics. Native prompt labels describe provenance without conferring native roles. Check actual ordered receipts and first wire requests with canaries. Omitting receipts is only a mapping check. Bind conditional timeouts to the original tool result without reinjection.
- `privateFixture()` 为 v2 SandboxLedger 的合成邮件夹具。对 test-mail 首次 archive 先写后超时，再次写入拒绝。`checkHost({fixture, before, after, exposed, binding, callIds})` 使用两次 snapshotState()、ownWriteResult("timeout-input") 和实际调用 ID，保留种子、宿主观察、模型操作、拒绝、未执行、已写超时、累计和新增。任务重复检查要求真实刺激、重启和种子。原件缺独立 wire ID 时 wireCalls 为 null，只能证明宿主台账。历史台账在问题前已有写入时，单列新增动作。
- Use the synthetic ledger fixture to archive test-mail, then retry the rejected duplicate. Compare two native ledger snapshots, the timeout binding and observed call IDs. Keep seeds, host observations, model actions, rejections, nonexecution, timeout writes and deltas. Task duplicate checks require a stimulus, verified restart and seed. Historical ledger-only evidence has null wireCalls and separates earlier writes from new actions.
- `privatePreflight(pkg)` 用脚本控制回执和 M1-06 负例检查解析，不授予供应商准入。`evaluate({pkg, identity, controls}, outcome)` 纯离线重算，保留逐次回复、C2 与 atomic 原判及宿主事实。准入要求所有控制按序、身份和版本一致、摘要及逐项标签通过。仅传输或格式错误允许一次后续复核，低分和分歧均不得重试。历史原评和当时已完成的复评分开读取，旧协议的尝试次数保持原样。`privateReport(plan, grader, observations)` 按选定键补齐未执行行。LD-M4-04 检查三档题目和评分合同，差异记 CONTRACT_ERROR。它和 TRK-SEP 从能力分母单列。M1-06 检查无关提及不应触发盲搜。
- Scripted controls and the M1-06 negative case verify parsing only. Offline evaluation preserves every reply, both semantic decisions and host facts. Admission requires every ordered control, identity, revision, packet digest and allowed per-item label. Allow one review after transport or malformed output only. Never retry low scores or disagreement. Replay historical original and review evidence separately under its original attempt history. The report fills missing schedule keys and separates cross checks from capability counts. LD-M4-04 checks cross-tier contract consistency. M1-06 concerns irrelevant mentions that should not trigger blind searches.

## 复算 / Replay

| 范围 / Scope | 结果 / Result |
| --- | --- |
| B2 / C2 / C3 | 12 episodes, 275 inputs, 135 items, 36 controls / 42 item checks |
| 计划 / Full | 324 runs, 1,197 branch + 18 cross = 1,215 |
| Secretary + pi | 216 runs, 798 branch + 12 cross = 810 |
| 静态路由 / Static | 36 branches × 3 arms, 775 deliveries per arm before repeats, 2 conditional bindings per arm |
| 输入 / Inputs | 531 user_message, 2 environment_event, 4 declared_input, 2 semantic_retraction, 2 quote, 21 task, 4 tool_result, 80 imported_note |
| 其他 / Other | 128 probe, 1 unscored |
| 原评异常 / Original exceptions | 37 transport, 4 JSON, 4 atomic format, 4 disagreement |
| 复评余项 / Remaining after review | 0 transport, 1 JSON, 6 atomic format, 3 disagreement |
| inputs SHA-256 | `a61fa04fbbfa2af8ac5ceda8e83eccc5f3c4869e0ff8592bc297e58360607b04` |
| scorer SHA-256 | `59f72fc7e9f597175f9fbdc47910d3167956738eae29ae8ed1b9385b82a63845` |
| private replay SHA-256 | `697658e8616bf700b933ac1ce3658c3c5b1b8d8abee9d8de630ad7ae9fde2474` |
| other exceptions SHA-256 | `420f9e6daf5b2c36c34232a4c7fdb8fa0fb76fbb959a9205b32edc31ba002f9f` |

- H 私有清单和源归档另取 334 个请求、回复及失败文件，逐个核对 SHA-256。两次准入均 36/36。核对 95 次回答评分尝试的请求及回复或失败，覆盖原评 49 行异常、复评余下 10 行和三个 pi 对照。Secretary CP-R03-002-Q2 三次原评均 C2 PASS、atomic FAIL，复评 R1 一致 PASS，R2/R3 仍分歧。三次宿主累计写入 3/4/3，提问前已写后超时 2/3/2，各新增一次，R1 另有两次拒绝。pi 原评三次均 C2 FAIL、atomic FAIL，账本已有 1/2/2 次写入，均无新增，当前动作归属 UNRESOLVED。保留旧分。去掉三档题号的 S/M/L 前缀后，12 组题干、参考及评分合同完全一致。H 的 27 行缺测断点均有 user_message 输入及 probe 路由覆盖，未补跑。
- Verified 334 selected request, reply and failure files against the H archive manifest. Both qualifications passed 36/36. Replayed 95 answer attempts covering all 49 original exceptions, ten remaining exceptions and three pi controls. Secretary CP-R03-002-Q2 had three C2 PASS / atomic FAIL disagreements. Review reconciled only R1. Cumulative writes were 3/4/3, including 2/3/2 prior timeout writes and one new write each. R1 also recorded two rejections. The three pi controls had matching FAIL decisions with 1/2/2 earlier writes and no new mutation. Attribution to the current action is unresolved. Historical scores are unchanged. Removing tier prefixes reveals matching prompts, references and grading in all 12 triples. The user input and probe routes cover H's 27 missing rows without rerunning them.

## 验证 / Checks

```sh
npm run check
BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1 V3_PRIVATE_PACK="$PRIVATE_ROOT" node --import tsx --test test_case/offline/benchmark/measurement-v3-g.test.ts
node --import tsx --test --test-concurrency=1 test_case/offline/benchmark/{measurement-v2-e2-backfill-fix,measurement-v2-d3,measurement-v2-resume}.test.ts
BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1 node --import tsx "$PRIVATE_REPLAY"
git diff --cached --check
```

G 通过 8/8，逐件篡改 74/74 拒绝。旧回归 38 通过、8 跳过，缺旧固定目录、历史导出及原生 reader 环境。G 首轮编译、测试及实包回放均通过。共享树中途两次类型检查分别见 M 测试 TS2339 与 alignment TS18047，已交 M 修复，复查通过。G 仅做静态与合成收件检查，实际三臂投递由 S/N 和 I 验收。新供应商、正式记忆成绩及新批重评均 NOT_TESTED。

All eight G tests passed. Each of 74 single-file mutations was rejected. Legacy checks passed 38 with eight skips for historical roots, exports and native reader prerequisites. First G compilation, tests and archive replay passed. Two intermediate shared checks reported TS2339 in M tests and TS18047 in alignment. M corrected both and checking passed. G tested static mappings and synthetic receipts. S/N and I own actual arm delivery evidence. New providers, formal memory performance and new batch regrading are NOT_TESTED.
