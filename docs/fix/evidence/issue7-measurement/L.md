# #7 L · LongMemEval 固定子集 / Frozen LongMemEval subset

[计划](../../fix_20261213_issue7_measurement.md) · [Plan](../../fix_20261213_issue7_measurement.en.md) · [API](../../../../test_case/online/benchmark/measurement/v3/longmem/index.ts) · [Tests](../../../../test_case/offline/benchmark/measurement-v3-l.test.ts)

2026-12-13 · `10411c85f8eabb80372ecbb18d6337e091131f14` · Node 22.22.0

| SHA-256 / commit | Value |
| --- | --- |
| cleaned S, Hugging Face | `98d7416c24c778c2fee6e6f3006e7a073259d48f` |
| upstream evaluator, GitHub | `9e0b455f4ef0e2ab8f2e582289761153549043fc` |
| original #121 manifest | `9c210063e0b110c9d7081ff9c717287cfad3f223776df6253fb9f4a2918a7566` |
| cleaned S | `d6f21ea9d60a0d56f34a05b609c79c88a451d2ae03597821ea3d5a9678c3a442` |
| static receipt | `0dbcc885ced9d497e35c6dad8290a85b5655bb702cbe90b513cdd5dddab432b4` |
| first eligible dev, serialized Delivery[] | `c1fed17e732a9bbfbd22913abd74674f40fa9645b02d2fb8dd60a0f37c38b634` |

| Split | Questions | Sessions | Future sessions | Blocked questions | Eligible | Target runs in L |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| dev | 6 | 284 | 5 | 1 | 5 | 0 |
| smoke | 42 + 8 | 2430 | 97 | 6 | 44 | 0 |

## 结果与接线

- 只读核验 #121 来源记录及六文件，以原 `dataset.ts` 重建。2026-11-17 封存回执核对归档及清单 SHA-256 后，只取原始 LongMemEval manifest。十个来源、输入和答案文件的字节哈希全部与封存一致。重建清单仅来源包摘要和机器路径有差异，最终使用原清单，忽略其中路径。两份 500 条语料的题号、类型、问题及答案一致，提问时间全部不同，只用 cleaned S 的时间。逐题核对原始及匿名 ID、顺序、分层和旧阻断。七题均保留原有 PUBLIC_FUTURE_SESSION，未换题或删会话。
- 时间保留原值和精度，缺时区用 UTC，显式偏移折算。秒和小数秒为精确时点，日、小时及分钟取可能的毫秒区间。历史最晚时刻不晚于问题最早时刻才可投递。同一精确时点按原序。非法、未来或区间重叠时整题阻断，保留分母。下面的 host 代码使用独立私有数据根，`dev[0]` 为固定代表例。每臂每题使用全新隔离域，按序通过实际记忆路径摄入 45 个 imported_note，再发一个 user_message。历史助手只出现在材料内，禁止直接写 journal。仅逐项投递 Delivery，禁止向目标挂载题包目录。
- `auditLongMem` 需要从实际接收回执还原的投递字段、按序的请求文本、工具与存储观察，以及只置于隔离侧的答案、标注、未来和评分目录诱饵。缺面传 null，确无工具调用传空数组。扫描结果只覆盖已观察文本。当前只验证投影与夹具。三系统真实接收、隔离域、诱饵与有效容量由 I 联调，L 单包均为 NOT_TESTED。
- `longmemeval-cleaned-s-system-subset-scripted-v1` 在目标停止后另启离线进程，复用 public-grading 五模板和 15 项正反、拒答及注入控制，复用 public-score 的内容访问指标。评分器、模板和控制摘要见 [scoring.ts](../../../../test_case/online/benchmark/measurement/v3/longmem/scoring.ts)。未知访问传 null。旧组件 reader 和工具上限独立保留。严格紧凑 JSON 要求键序、绑定包摘要及控制顺序一致。格式或控制错误与不确定裁决为 UNRESOLVED。脚本控制仅验接线，未调真实模型，未测能力或官方成绩。smoke 无可派发输出。
- 首次找不到旧中转包，改从私有 NAS 的原始来源目录读取。首次提取因少算归档成员的 `facility/` 前缀未命中，修正后完成读回验证。首次 check 遇并行 H 的 TS2783，H 修复后复测通过。原始记录私有保留。下列默认和私有测试分别 5/5 和 6/6 通过，check 与差异检查通过。

## Results and integration

- Verified the six #121 sources and rebuilt inputs with the original `dataset.ts`. Checked both archive and inventory SHA-256 against the 2026-11-17 receipt and recovered only the original LongMemEval manifest. All ten source, input and gold hashes matched. Only machine paths and the transfer bundle digest differed in the rebuilt manifest. Use the original bytes and ignore embedded paths. All 500 IDs, types, questions and answers agree with the oracle. All question dates differ. Use cleaned S dates exclusively. Original IDs, opaque IDs, ordering, strata and seven whole-question PUBLIC_FUTURE_SESSION blocks reproduced without replacements or dropped sessions.
- Preserve raw timestamps and precision. Assume UTC for unzoned values and convert explicit offsets. Seconds and fractional seconds are instants. Days, hours and minutes span their possible millisecond intervals. Admit history only when its latest possible instant is at or before the earliest question instant. Preserve precise ties in source order. Invalid, future and ambiguous dates block the sample and retain its denominator. Use a new isolated domain per arm and sample. Deliver only the 45 imported notes of the first eligible dev sample through normal memory ingestion, followed by its single current user question. Historical assistant speech stays within material. Never write a journal or mount the dataset into the target.
- Supply `auditLongMem` with normalized actual receipts, ordered wire texts, tools, storage and private canaries for answers, annotations, future material and grading paths. Use null for missing evidence and an empty tool trace for observed zero calls. The scan covers only supplied texts. L tested projection and fixtures. Real per-arm ingestion, isolation, canaries and effective capacity remain NOT_TESTED here and require integration in I.
- The scripted subset variant above reuses five reviewed public-grading templates, 15 positive, negative, abstention and injection controls, and public-score content-access metrics in a separate offline process after target shutdown. See scoring.ts for hashes. Unknown retrieval stays null. The component reader and its fixed tool cap remain separate. Compact ordered JSON binds the packet digest and ordered controls. Malformed, control-failing and uncertain submissions remain UNRESOLVED. Scripted labels test wiring only. No smoke dispatch, live model, capability assessment or official score.
- The old transfer path was absent. Used the private NAS source directory. Initial extraction missed the `facility/` prefix. Corrected it and verified readback. The first check encountered concurrent H's TS2783. H fixed it and the rerun passed. First logs remain private. Default tests passed 5/5, private tests 6/6. Type and diff checks passed.

```ts
const { manifest, corpus } = loadLongMem(root)
const { dev, rows, blocked } = compileLongMem(manifest, corpus)
const sample = dev[0]
const audit = auditLongMem(sample.deliveries, observed, canaries)
const s = prepareLongMemScore(corpus, sample.id, response, null)
const raw = JSON.stringify({packet:s.sha256, controls:s.scriptedControls, label:"unresolved"})
const verdict = scoreLongMem(s.sha256, raw)
```

```sh
npm run check
node --import tsx --test --test-concurrency=1 test_case/offline/benchmark/measurement-v3-l.test.ts
LONGMEM_FROZEN_ROOT="$FROZEN" node --import tsx --test --test-concurrency=1 test_case/offline/benchmark/measurement-v3-l.test.ts
git diff --check
```
