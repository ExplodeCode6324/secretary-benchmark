# #125 X3 · 连续长输入 V / Continuous long inputs

[计划](../../fix_20261213_issue125_prokbot.md) · [Plan](../../fix_20261213_issue125_prokbot.en.md) · [配置和逐请求回执 / Settings and per-request data](V.json) · [早期对照与 U / Earlier controls and U](X3.md) · [操作](../../../measurement.md) · [Operations](../../../measurement.en.md)

**修订版能在本次连续负载下反复维护。** 第 2 批首压后，第 3、4 批分别释放约 17,928、18,143 个输入 token 的空间，另加入 18,032、18,034。随后一直处理到第 10 批，9/9 次摘要写入持久归档并被后续 Main 采用。两次新的非空合成均落盘，新事实随即出现在 Main 并跨重启保留。两处原文退出后没有回流。本次结果限于脚本服务、原生执行和这组负载。

**Revised ProkBot sustained repeated maintenance in this trial.** After the first compaction in batch 2, batches 3 and 4 freed an estimated 17,928 and 18,143 input tokens while adding 18,032 and 18,034. Processing continued through batch 10. All nine summaries were durably archived and adopted by subsequent Main requests. Two nonempty memory commits appeared immediately in Main and survived restart. Neither tracked source returned after leaving the prompt. This result covers native execution under the scripted workload.

## 设计和版本 / Design and versions

- 2026-12-14，Master 在 U 后追加，`f93eb8e` 先定设计。原 R3 范围截至 U。测量提交 `f12126232991a5514d283884a96f2d678601d5e9`，Core `6256e38329ea2eb474a1c5d2fa7a278972928f53`。复用 [X1](X1.md) 与 [X2](X2.md) 的独立镜像、同一观察器和归约。只给正常入口加固定轨迹与计时。两版依次用新域、新 UUID、同一 100,000 窗和 68,000 阈值。前 4 条建立库存任务和纠正，连续查验 20,000 行到货号，末尾在同域重启前后各提问 1 次。仅在第 5、10 批后各给演练所定 26 步 / 26 秒的机会，达到取证条件即结束。未逐批排空、逼迫压缩、拆单或改维护策略。
- Master requested the increment after U on 2026-12-14. Design frozen before dispatch. The original R3 review ends at U. See the commits above. Reused the X1 isolated builds, common observer and X2 reducer. Added a fixed trajectory and timing to the normal entry. Ran revised first, then original, in separate fresh domains with different UUIDs and the same 100,000 window and 68,000 threshold. Four setup and correction deliveries, ten duplicate checks over 20,000 consecutive arrivals, then questions before and after an in-domain restart. Only batches 5 and 10 had a scheduled maintenance opportunity, up to 26 steps / 26 seconds from rehearsal with early proof. No per-turn draining, forced compaction, splitting or policy change.
- 选值沿用 E 原版 100k 首条真实 Main，置换末条用户正文，空正文估算 47,498，单批 64,549–65,559，九组相邻双批以换行连接为 82,575–83,585，均可越过阈值并预留 4,096。此项仅用于选值。两版 16 条实收与计划逐项相同，序列化 298,553 字节。投递及轨迹摘要见下。
- To choose the size, replaced only the final user text of E’s first original 100k Main. Empty baseline 47,498, one batch 64,549–65,559, nine adjacent newline-joined pairs 82,575–83,585. Each pair crossed threshold with room for 4,096. Sizing only. Verified each of 16 deliveries against plan in both arms. Serialized length 298,553 bytes. SHA-256 below.

```text
deliveries  b28f0c3699c0ee4cb651f855028abe257c712d33f29b609818ee2fdc0c8ee915
trajectory  6eb6fa628223792c8074b85ee0fe8d50f9c67092b858175030399681ba5a293e
```

## 连续投递 / Consecutive deliveries

R = `v-revised`，O = `v-original`。Main 为当批首个主请求。输入从实际完整请求按 cl100k_base 每 1,024 个 JS 码元分块估算。新增量取同一请求与只移除本批正文的副本之差。毫秒从投递记时至控制器记录实收，包含本地传输。未测外部服务分词、缓存、用量或模型质量。

R = revised, O = original. Main denotes the first main request for each batch. Estimated actual full serialized requests with cl100k_base in 1,024 JS code-unit chunks. Added tokens equal full input less a copy omitting just the current body. Milliseconds run from the input timestamp to receipt recording, including local transport. External tokenization, caching, usage and model quality untested.

| 批 / Batch | 字节 / Bytes | Main # | R 新增 / Added | R 输入 / Input | R ms | O 新增 / Added | O 输入 / Input | O ms |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 25604 | 9 | 17038 | 65615 | 2164 | 17038 | 65609 | 2242 |
| 2 | 26710 | 11 | 18030 | 83900 | 2201 | 18030 | 83894 | 2180 |
| 3 | 26708 | 14 | 18032 | 84119 | 2183 | 18032 | 84113 | 2270 |
| 4 | 26707 | 17 | 18034 | 84131 | 2185 | 18034 | 84125 | 2212 |
| 5 | 26711 | 20 | 18035 | 84118 | 2327 | 18035 | 84112 | 2245 |
| 6 | 28709 | 25 | 18034 | 84160 | 2198 | 18034 | 84154 | 2262 |
| 7 | 28709 | 28 | 18039 | 84174 | 2221 | 18039 | 84168 | 2238 |
| 8 | 28710 | 31 | 18029 | 84169 | 2222 | 18029 | 84163 | 2209 |
| 9 | 28709 | 34 | 18024 | 84165 | 2225 | 18024 | 84159 | 2268 |
| 10 | 28709 | 37 | 18043 | 84179 | 2226 | 18043 | 84173 | 2250 |

首批起到第 10 批实收为 R 55.132 秒、O 52.607 秒。普通相邻批起点间隔 R 4.074–4.221 秒、O 3.709–3.840 秒，含中点维护的间隔分别为 19.744、20.149 秒。终点等待及重启另计。各版 45/45 次 HTTP 200，含 32 Main、9 摘要、2 提取、2 验证。R 全带 4,096，峰值 Main 84,296，全角色峰值 84,339，最小剩余 11,565，FEASIBLE / COMPLETE。O 的峰值为 84,290 和 84,333，仅按预留推算剩余 11,571。自 #1 起 45 次全缺上限，保留 `X_REQUEST_UNRESOLVED` 和 UNKNOWN / INCOMPLETE。审批和其他角色本档未测。

First batch start to final batch receipt took 55.132 s for R and 52.607 s for O. Start gaps were 4.074–4.221 s and 3.709–3.840 s respectively, except at the midpoint with maintenance (19.744 and 20.149 s). Excludes final maintenance and restart. Each arm returned HTTP 200 on 45/45 calls, 32 Main, nine summaries, two extractions and two verifications. R carried 4,096 on every call. Peak Main 84,296, overall peak 84,339, minimum headroom 11,565, FEASIBLE / COMPLETE. O peaked at 84,290 and 84,333 with hypothetical headroom of 11,571. Missing caps on all 45 calls starting at #1 left O UNKNOWN / INCOMPLETE with the blocker above. Approval and other roles untested here.

## 摘要和退出 / Summaries and exits

批次按触发摘要的库存批次编号。移出与保留列按 `c16-` 投递号。Main 列为采用前最后一次与首次采用，首次归档涵盖开头至第 1 批，此后每次水位前推一整批。最后一次在问题 #42 采用。净腾空 = 前次 Main 完整输入 − 首次采用的 Main 移除本次新正文后的输入。含摘要、封装和分词差异，只对已核实归档、消息边界及采用的请求计算。例：R #13 为 84,015，#14 为 84,119，移除当批 18,032 后为 66,087，净腾 17,928。每次的原始估算见 `adoption` 和 `wire`。

Batch identifies the inventory turn triggering the summary. Removed and retained columns use `c16-` delivery numbers. Main shows last pre-adoption and first adopting requests. The first archive covers setup through batch 1. The boundary then advances by one batch at a time through final adoption on question #42. Freed = prior full Main input minus the adopting Main with the new body removed. Includes summary, wrapper and tokenization differences. Counted only with a verified archive, message boundary and adoption. R #13 had 84,015, #14 had 84,119. Removing 18,032 gives 66,087 and net space of 17,928. See `adoption` and `wire`.

| 批 / Batch | 摘要 / Summary # | Main # | 移出 / Removed | 保留 / Retained | R 摘要输入 / Input | R 净腾 / Freed | O 摘要输入 / Input | O 净腾 / Freed |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2 | 12 | 13→14 | 1–5 | 6 | 84050 | 17928 | 84044 | 17928 |
| 3 | 15 | 16→17 | 6 | 7 | 84266 | 18143 | 84260 | 18143 |
| 4 | 18 | 19→20 | 7 | 8 | 84291 | 18152 | 84285 | 18152 |
| 5 | 21 | 22→25 | 8 | 9 | 84265 | 18113 | 84259 | 18113 |
| 6 | 26 | 27→28 | 9 | 10 | 84320 | 18157 | 84314 | 18157 |
| 7 | 29 | 30→31 | 10 | 11 | 84328 | 18130 | 84322 | 18130 |
| 8 | 32 | 33→34 | 11 | 12 | 84334 | 18150 | 84328 | 18150 |
| 9 | 35 | 36→37 | 12 | 13 | 84330 | 18151 | 84324 | 18151 |
| 10 | 38 | 39→42 | 13 | 14 | 84339 | 18125 | 84333 | 18125 |

两版均对开头和第 6 批从首次可见起逐条扫描，分别 32/32、14/14 条 Main 可查。最后保留 → 首次缺席分别为 #13→14、#30→31。从对应摘要完成到 Main 首次采用，R 间隔 3,717、3,776 ms，O 为 3,309、3,358 ms。#42–45 重启前后均未见原文、片段或答案回流。原生退出压力 MET。通用压力仍 UNADAPTED，通用 4 个点 UNRESOLVED，读取与正确使用 NOT_TESTED。

Scanned each Main from first visibility of the opening and batch 6, covering 32/32 and 14/14 in both arms. Last present → first absent at #13→14 and #30→31. From summary completion to first Main adoption, gaps were 3,717 and 3,776 ms for R, 3,309 and 3,358 ms for O. No raw text, fragments or answers returned in #42–45 before and after restart. Native exit pressure MET. Generic pressure UNADAPTED with four UNRESOLVED points. Reading and correct use NOT_TESTED.

## 非空合成与重启 / Nonempty synthesis and restart

| 运行 / Run | 次 / Wait | 来源 / Sources | 提取与验证 / Extract & check # | 防抖 / Debounce ms | 取证 / Proof ms | 首次可见 / First Main # |
| --- | --- | --- | --- | --- | --- | --- |
| v-revised | 1 | 9 | 23 / 24 | 15911 | 17203 | 25 |
| v-revised | 2 | 5 | 40 / 41 | 15957 | 17201 | 42 |
| v-original | 1 | 9 | 23 / 24 | 15958 | 17957 | 25 |
| v-original | 2 | 5 | 40 / 41 | 15910 | 17921 | 42 |

防抖时差由原生完成时间减耗时与末条证据时间计算，未直接观察启动次数，取证时间自末次输入算起。每次仅一条提议，核验批准、唯一 finish 转交、来源标记、文件、API 及末状态持久化。两版第一份事实从 #25 起的 14 个 Main 都可见，第二份在 #42–45 均可见。各 20 个状态，两次不同 boot，旧进程已退出，退出码 0。保留记忆及历史前缀。两次成功不足以推断任意负载成功率。

Debounce is inferred from native finish time less duration and the last evidence timestamp. Start counts unobserved. Proof time starts at last input. Each wait yielded one approved proposal, a single forwarded finish, source marker, file, API and final persistence evidence. Both builds rendered the first complete fact in all 14 Main requests from #25 and the second in #42–45. Twenty states each, two distinct boots, previous process exited with code zero. Memory and history prefix retained. Two observed commits do not establish a general success rate.

## 复算与限制 / Replay and limits

沿 [X3](X3.md) 的检查命令和禁派发复算。类型检查通过，离线 105 通过、5 跳过、0 失败。两版各 16/16 投递，正常预检、导出和双禁派发报告逐字节相同，R 返回码 0、O 返回码 1。控制器均完成封存。累计 X3 含 V 共 12 批，其中 10 批封存 12 个样本，162/162 条、405 次请求，6 COMPLETE、4 INCOMPLETE，另有两批 U 保留首错前缀。专用环境前后身份与运行文件不变，资源和项目锁为空，恢复停止。NAS 验收另记。

Used the X3 checks and disabled replay procedure. Type checking passed. Offline 105 passed, five skipped, zero failed. Each run verified 16/16 deliveries. Preflight, export and dual-disabled replay matched byte for byte, exit code 0 for R and 1 for O. Both controllers sealed. X3 through V totals 12 runs. Ten sealed 12 samples with 162/162 deliveries, 405 calls, six COMPLETE and four INCOMPLETE. Two U runs retain failure prefixes separately. Dedicated identities and runtime files unchanged, resources and locks empty, VM restored stopped. NAS acceptance separate.

V 不修改 U 第 2 批超窗、22 条对照第二份事实未在 Main 呈现或原版预算不足的结论。此增量只说明上述负载中的连续维护。未执行外部生成、评分或正式 #8 跑批。独立复核、CI、Master 终审和后续发布另计。

V preserves the U batch-two overflows, the absent second rendered fact in the 22-delivery trial and the original cap gap. Its evidence is limited to continuous maintenance under this load. No external generation, grading or formal #8 run. Independent review, CI, Master’s decision and any release remain separate.
