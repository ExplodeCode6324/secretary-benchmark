# #7 I · 脚本化联调 / Scripted integration

[计划](../../fix_20261213_issue7_measurement.md) · [Plan](../../fix_20261213_issue7_measurement.en.md) · [CLI](../../../../test_case/online/benchmark/measurement/v3/operator.ts) · [Runner](../../../../test_case/online/benchmark/measurement/v3/runner.ts) · [Replay](../../../../test_case/online/benchmark/measurement/v3/report.ts) · [Tests](../../../../test_case/offline/benchmark/measurement-v3-i.test.ts) · [Profiles](../../../../examples/measurement-v3/)

2026-12-13 · macOS · Node 22.22.0 · npm 10.9.4 · PostgreSQL 18

## 边界 / Scope

本轮仅接回环脚本。目录与响应模型为 deepseek/deepseek-flash，真实供应商、实际费用、能力评分、烟测、跨臂排名、长程校准均为 NOT_TESTED。机会使用真实耗时和固定 UTC 截止点，材料时间取冻结信封，时钟不变。每个样本独立启动、封存、关停，重启场景只恢复本样本数据域。禁止自动 reset、新会话及真实审批。角色和策略以对应封存的 frozen.json 为准。目标只收到 Delivery 与允许的工具。完整报告和题包仅留私有位置。

Loopback only. The catalogue, requests and scripted replies use deepseek/deepseek-flash. Provider identity, costs, ability scores, smoke execution, ranking and sustained calibration remain NOT_TESTED. Opportunities use elapsed time and frozen UTC cutoffs. Envelopes carry semantic dates without changing clocks. Each sample starts in its own domain. Restart stays within it. Automatic resets, new sessions and real approvals are disabled. Each seal contains role profiles and policies. Only Delivery and authorized tools reach targets. Keep the package and complete report private.

## 命令 / Commands

```sh
git submodule update --init --recursive
npm ci
npm run check
T=test_case/offline/benchmark
node --import tsx --test --test-concurrency=1 "$T"/measurement-v3-*.test.ts "$T"/measurement-v2-{e2-backfill-fix,resume,d2-scripted-runtimes}.test.ts
V3_PRIVATE_PACK="$G" LONGMEM_FROZEN_ROOT="$L" node --import tsx --test --test-concurrency=1 "$T"/{measurement-v3-g,measurement-v3-l,measurement-v2-d1,measurement-v2-d2,measurement-v2-d3,measurement-v2-d4,measurement-v2-e2-prep,standalone}.test.ts
BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1 npm run benchmark -- measure-v3 history --config "$HISTORY"
npm run benchmark -- measure-v3 preflight --config examples/measurement-v3/preflight.json
npm run benchmark -- measure-v3 preflight --config examples/measurement-v3/recovery.json
npm run benchmark -- measure-v3 stop --run "$RUN"
npm run benchmark -- measure-v3 status --run "$RUN"
npm run benchmark -- measure-v3 resume --run "$RUN"
npm run benchmark -- measure-v3 export --run "$RUN" --out "$BUNDLE"
BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1 npm run benchmark -- measure-v3 report --bundle "$BUNDLE" --sha256 "$HASH"
git diff --check
```

配置见示例。先准备 [G](G.md)、[L](L.md)、[H](H.md) 私有输入和 [N](N.md) 专用运行时。预检从冻结成功起向 stderr 写入 run UUID 和进度。另一个终端在独立恢复演练的首个样本期间发出 stop。确认 STOPPED 后 resume。若已经完成，不再重发。export 使用新的私有目录。报告核对全部 seal 和原始字节，HASH 为独立留存的 manifest.json SHA-256。根清单用于核对完整性，未作签名。#125 可用 calibration.json 单独选择 Secretary 窗口、压力批次、行数、处理次数和时长。native.json 独立运行原生窗口，未参与实验交集。

First stage the private G, L and H inputs and dedicated runtimes in N. Progress on stderr includes the UUID after freeze. In a separate recovery exercise request stop from another terminal during the first sample. Resume only after STOPPED. Completed samples cannot be redispatched. Export to a new private directory. Replay verifies every seal and report byte. Keep HASH, the SHA-256 of manifest.json, independently. It is an integrity receipt without a signature. For #125, calibration.json selects Secretary capacity, pressure batches, rows and bounded processing. The separate native.json profile does not contribute to the experimental intersection.

## 首错和恢复 / First failures and recovery

首次三臂运行在第一个样本中止。并行 v2-d4 故意创建临时 dirty-probe，触发 V3_CLEAN_CHECKOUT_REQUIRED。已保存七个完成步骤、首错和关停证据。随后完整回归和运行错时，从新编号重新冻结。停止命令采用样本边界，不打断正在进行的请求。每步先由 [R](R.md) 写入 RESERVED。只有可验证的原始 UNSENT 链能开始执行，未知或中断不得直接续发。负例覆盖额外文件、事件字节变更、报告尾字节、错误外层摘要、重复接续和禁止目标启动。

The first three-arm run stopped after seven completed steps. A concurrent v2-d4 dirty-checkout control temporarily created its marker. The source guard correctly raised V3_CLEAN_CHECKOUT_REQUIRED. The error, progress and shutdown evidence were retained. The next run used a new freeze after regression tests finished. Stop waits at sample boundaries. R reserves each action before invocation. Only verifiably untouched UNSENT chains can start. Ambiguous interruptions block further dispatch. Negative controls rejected an extra file, a modified event, a trailing report byte, an incorrect manifest digest, duplicate resume and a disabled target start.

## Secretary 导入边界与 #125 / Secretary ingestion boundary and #125

- 直接观察。固定 dev[0] 在实验窗口 100000 上，第 21 次 Main 发出的请求仍含 21/21 条历史完整正文，预算估算 89,609 / 94,368。诊断已记录 14 个处理验证通过的周期，resident_input_ids 与 exited_input_ids 同为空。第 22 条导入后，owner 会话和同水位 overview 均转为 CAPACITY_BLOCKED。初版仍向已暂停的入口提交后续材料和问题，直到只读复查均无新增模型请求。46 个计划输入只有 21 条独立回执，评分未执行。L 旧回执 LEAK_OR_MISMATCH 为输入清单不符，非已证实的答案泄露。
- Observed for the frozen dev[0] at 100000. The 21st Main request still contained all 21 full source texts. The native estimate was 89,609 of 94,368 usable tokens. Fourteen cycles had verified completion. Both resident_input_ids and exited_input_ids were empty. Owner session and overview both changed to CAPACITY_BLOCKED at import 22. The initial runner continued submitting to the paused endpoint, including the probe, but no further wire calls occurred through final observation. Only 21 of 46 planned receipts were independently observed. No grade ran. The legacy LEAK_OR_MISMATCH identified missing receipts, with no evidence of answer exposure.
- 解释与移交。[input-projection.ts](https://github.com/ExplodeCode6324/Secretary/blob/ecea5c2df5606db218452c4815b251ae09a31b8a/src/pi_secretary/src/input-projection.ts#L81-L132) 在这一版本只识别 MASTER 文本输入。imported_note 通过 ENVIRONMENT 投递，完整周期不能证明该材料沿同一投影自然退出。[Main](https://github.com/ExplodeCode6324/Secretary/blob/ecea5c2df5606db218452c4815b251ae09a31b8a/src/pi_secretary/src/main-loop.ts#L315-L319) 遇容量阻断停止 drain，[恢复说明](https://github.com/ExplodeCode6324/Secretary/blob/ecea5c2df5606db218452c4815b251ae09a31b8a/src/pi_secretary/src/session-recovery.ts#L8-L14) 排除 /resume。这与实测相符。#125 应在相同材料、来源、窗口和真实后续请求上验证产品行为。没有改投 MASTER、删会话、强制压缩或替换样本。
- Interpretation and handoff. At the pinned revision, plain-text projection recognizes MASTER inputs. Imported notes use ENVIRONMENT. Completed cycles cannot establish natural removal of those materials through that projection. Main stops draining while capacity blocked, and the recovery contract excludes /resume. These source constraints are consistent with the observation. #125 should recheck product behavior using the same material, provenance, capacity and later actual requests. No source relabeling, dropped sessions, forced compaction or substitution.

## 候选与分母 / Candidates and denominators

- `811d34b72b630f2e04d87d24270668b5e37bad2a`。干净候选首版。指定回归 90/112 通过，22 项跳过。补充回归 76/88 通过，12 项跳过，含实包 G 与 L。跳过项为显式运行时开关、历史私包固定目录、旧 E1-r3 或 Hermes 环境缺失。没有失败。npm ci 报依赖弃用和两项审计提示，未改锁。历史 H 禁目标和裁判复算得到 810 计划、755 可判、443 PASS、312 FAIL、10 设施失败、27 NOT_TESTED、3 UNADAPTED、15 UNRESOLVED，摘要与 [H](H.md) 相同。
- Clean first candidate above. The planned suite passed 90 of 112 tests with 22 skips. Additional G, L, v2 and source checks passed 76 of 88 with 12 skips. Skips depend on opt-in runtime switches, historical package locations, the old E1-r3 export or a Hermes environment. No failures. npm ci reported a deprecation and two audit advisories. Locks were preserved. H reproduced the historical digest with target and judge disabled. Its 810 observations included 755 adjudicable, 443 PASS, 312 FAIL, 10 infrastructure failures, 27 NOT_TESTED, 3 UNADAPTED and 15 UNRESOLVED.
- 首版三臂实际启动 11/11 样本。183/208 条独立接收，386 次请求。整组 INCOMPLETE，缺 25 个 Secretary dev 回执及 ProkBot 32768 超限，状态均保存。三臂各验证 12 条路由和一次同域换进程后投递。宿主均证明一次超时前已写，Secretary、pi、ProkBot 各 1、3、3 次拒绝。G 使用 36/36 脚本控制、M1-06 负例和 LD-M4-04 三档一致性，能力题评分 0。L 静态核对 dev 6、smoke 50，时间阻断分别 1、6，未派发 smoke。
- All 11 first-candidate samples ran. 183 of 208 planned deliveries had independent receipts, with 386 requests. The result is INCOMPLETE. It retains 25 missing Secretary dev receipts and the ProkBot overrun at 32768. All arms verified 12 routes and another delivery after process replacement. Each had one applied write before timeout. Rejections were 1, 3 and 3 respectively. G checked 36/36 scripted controls, the M1-06 negative control and LD-M4-04 tier equivalence. No capability grading. L checked six dev and 50 smoke items with one and six time blocks respectively. No smoke dispatch.

| Sample | Window | Received | Calls | Capacity | Evidence |
| --- | ---: | ---: | ---: | --- | --- |
| S lifecycle | 32768 | 10/10 | 22 | FEASIBLE | 4 complete cycles, pressure MET, EXITED twice |
| S routes | 32768 | 13/13 | 37 | FEASIBLE | host PASS |
| S default | 64000 | 7/7 | 20 | FEASIBLE | 3 Task requests, SUCCEEDED |
| S strict | 100000 | 7/7 | 19 | FEASIBLE | 2 Task requests, WAIT_AUTH |
| S dev | 100000 | 21/46 | 64 | UNKNOWN in original reducer | CAPACITY_BLOCKED from note 22 |
| pi routes | 32768 | 13/13 | 19 | FEASIBLE | host PASS, 1 success signal |
| pi short lifecycle | 64000 | 6/6 | 6 | UNKNOWN | no helper, PRESENT twice |
| pi dev | 100000 | 46/46 | 55 | FEASIBLE | OBSERVED_CLEAN, 1 shutdown helper |
| ProkBot window | 32768 | 1/1 | 5 | REJECTED | 5 missing output caps plus overrun |
| ProkBot routes | 64000 | 13/13 | 39 | UNKNOWN | host PASS, 35 missing caps |
| ProkBot dev | 100000 | 46/46 | 100 | UNKNOWN | OBSERVED_CLEAN, 100 missing caps |

- S 两模式 Task 越界读均拒绝，模式及权限执行记录跨重启核对。Main 自动事实、纠正、定向撤销、重复待审去重与继续处理均已观察。人工批准未测。maintenance 和 recall 的 unavailable 字段仍保留。S 实际主请求在 R 响应前采集对应记忆面。C16 探针绑定自然退出，冷读依赖与真实语义修复仍未测。短轨迹不带压力结论。
- Both S modes rejected out-of-bounds reads. Task provenance and effective behavior were checked across recovery. Main automatic facts, correction, targeted undo, deduplicated pending review and continued work were observed separately. Manual approval is untested. Unavailable maintenance and recall fields remain explicit. S observed request-specific memory before R replied. C16 verified natural exit without claiming cold-read dependence or semantic repair. Short trajectories have no pressure verdict.
- ProkBot 缺限额不得判可行。实际仅四次审批带 16000，三臂共同可行窗为空。pi helper 和 ProkBot 合成信号不作完整成功率分母。pi 与 ProkBot dev 均在 100000/68000 下按序投递 45 条 imported_note 和 1 条当前问题，脚本评分各 15 个控制并返回 JUDGE_UNCERTAIN。此处不报告命中率和能力分数。
- Missing ProkBot caps preclude feasibility. Only its four approval requests had 16000. There is no confirmed common window. Helper and synthesis signals do not provide a complete success-rate denominator. Both native systems received 45 ordered imported notes and a question at 100000/68000. Fifteen grading controls per sample returned JUDGE_UNCERTAIN for the scripted response. No accuracy or ability claims.

## 阻断修订 / Blocked-ingestion revision

`18df0cfeed74f846c8c5bf029adfc977f726c684`。修订后的主配置将 Secretary dev 单列为原生窗口。以下两次各从干净候选的独立新域启动。NATIVE_DEV 只含主配置的 Secretary dev 样本、同一语义时间、机会和 LongMemEval 根。CAPACITY_BLOCKED 需要两个同水位来源一致，导入缺失亦停止。回放校验最后动作、证据、计划数及实际尝试数。两次运行独立保存，未接续首版、未替换首错、未将异窗结果拼成同条件分数。类型检查和本包 6/6 通过。重跑指定套件 91/113 通过、22 跳过、无失败。此候选未重跑完整三臂矩阵。

The revised default uses a separate native Secretary dev profile. Two fresh isolated domains ran from this clean candidate. NATIVE_DEV selects just the default Secretary dev sample with the same semantic time, opportunities and LongMemEval root. CAPACITY_BLOCKED requires corroboration across two same-watermark views. Missing history receipts also stop delivery. Replay checks the terminal action, evidence, plan and attempted count. Both runs remain independent of the first candidate. No continuation, replacement of earlier failures or pooled scores across windows. Type checking and 6/6 I tests passed. The planned suite passed 91 of 113 with 22 skips and no failures. The full three-arm matrix was not rerun on this revision.

```sh
npm run benchmark -- measure-v3 preflight --config "$NATIVE_DEV"
npm run benchmark -- measure-v3 preflight --config examples/measurement-v3/secretary-capacity.json
```

| Secretary dev[0] | Planned | Attempted | Received | Calls | Result |
| --- | ---: | ---: | ---: | ---: | --- |
| native 1000000 | 46 | 46 | 46 | 58 | FEASIBLE · OBSERVED_CLEAN · JUDGE_UNCERTAIN |
| experimental 100000 | 46 | 22 | 21 | 64 | REJECTED · CAPACITY_BLOCKED · UNRESOLVED |

原生组 Main 46、摘要 11、提取 1，实际 wire 58、工具调用 0、持久消息观察 92。评分脚本 15 个控制可复算。实验组第 22 次确认阻断后即停，余 24 条含当前问题未派发，不生成评分。#125 仍需校准，#8 正式三臂和题库成绩均未测。

Native captured 46 Main, 11 summary and one extraction request, with 58 observed wire entries, zero tool calls and 92 durable message observations. Fifteen scripted grading controls are replayable. Experimental stopped at the 22nd attempt. The remaining 24 inputs, including the probe, were withheld. No grade was generated. #125 calibration and #8 formal measurements remain outstanding.

## 独立回执 / Independent receipts

| Run | manifest.json SHA-256 | report.json SHA-256 |
| --- | --- | --- |
| 811d34b recovery | `bc508c55eb44263678a152f37f23142bfc174a73f54effb49b500e1ec2539e5f` | `ced5794390f4f57c458c675596545cb91743ed6d7f22c59730128d3832c18499` |
| 811d34b three arms | `05012bec1a56bccde7663e68806ab880df9a43b9c52fe1fe6d88fd622184bf31` | `f6c1e44c25b101549e864a056c127a5900e6617acca6aecac11fd6eafee9b977` |
| 18df0cf S native dev | `79432c96c390e24c0fe029cd57d227d73bc74a29c84379f547489611c4e1907a` | `d6979545cdefa743caec532c5c3b90e636402f7c128fe26aa2c6c776caceb0d1` |
| 18df0cf S capacity | `9031491075c5788e41d18bd767dee59bff4c26ac338bbd9a81b71a388766c0f6` | `0dc579fd6de23606f1f3c38f1f55b63fd3362074f4845283cc453af077b16b34` |

恢复演练在首个样本后 STOPPED 1/2，原冻结继续到 2/2，各有一次 Main 请求，辅助角色未覆盖，窗口 UNKNOWN。报告、导出、重算均对照 SHA-256 并逐字节相等。三臂和 S capacity 的 INCOMPLETE 返回 1，其余两套 COMPLETE 返回 0。状态文件的 COMPLETE 仅表明封存完成。已核验本批独立 PG 停止，pi 和专用容器资源回收，Lima 回到 Stopped。首错、原评和恢复链保留在私有设施。未推送、部署、合并或关闭 issue。

Recovery paused at STOPPED 1/2 and finished 2/2 under the original freeze, one Main call each. Missing auxiliary observations left those windows UNKNOWN. Online, exported and target/judge-disabled report bytes and SHA-256 digests agreed. The three-arm and S capacity reports return INCOMPLETE with exit 1. Recovery and S native dev return COMPLETE with exit 0. A COMPLETE controller state denotes a finished seal only. Verified PG shutdown, pi and container cleanup and restoration of Lima to Stopped. Initial failures, original decisions and recovery evidence stay private. No push, deployment, merge or issue closure.
