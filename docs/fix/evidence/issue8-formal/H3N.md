# #8 H3N · ProkBot 正式运行接线 / ProkBot formal execution

[计划](../../fix_20261214_issue8_formal.md) · [Plan](../../fix_20261214_issue8_formal.en.md) · [H2](H2.md) · [H4](H4.md) · [API](../../../../test_case/online/benchmark/measurement/formal/prokbot/index.ts) · [Offline](../../../../test_case/offline/benchmark/measurement-formal-prokbot.test.ts) · [Lima](../../../../test_case/offline/benchmark/measurement-formal-prokbot-lima.test.ts)

2026-12-14 · `codex/issue8-h3n` → `codex/issue8-formal` → `main` · Node 22.22.0 · npm 10.9.4

## 交接 / Integration

- H2/H4 公共基线 `a5a04829`，W2 最小接口 `025c573b`。接入 R-B `b135fb4a` 后只派发 W3，保留 W1、W2 复算。W3 两段各 12 次输入，再按原定步骤完成工具、恢复与追问，重启后追加两条固定中性输入。私题仍完整投递，逐次记录合成实际见到的来源、头尾截取、候选数和缺失。原生队列上限 12。截取不算整件读取，缺失不算完成。
- H6 在每次重建配置时调用 `prokbotSettings(variant, window)`，将实际构建、适配文件、权限与提示摘要放进 H4 双臂条件。单臂入口 `executeProkbot(options, mode, schedule, signal?)` 仅接受私题的 `window`、`preflight`、`formal`，返回 `{cursor,total,paused}`。用实时 `current()` 核锁、材料与清单，逐次验证冻结。部署域、凭据和实发由外层 H2/H6 管理。夹具路由仅限回环。
- 原版优先。每条请求核服务名、角色、推理、实际生成上限、工具和安全余量，分开记录本地估算及返回用量。主、压缩、合成和验证为 4096，低档推理，流式且要求用量。审批为 16000，低档推理，非流式。原版无 cap 时出站前阻断，保留首错，不补字段。原版不可核时，按许可把 `native-budget-v1` 的 100000 窗单独冻结。只保存校验摘要，禁止分发受限构建。
- 按 H4 时点提供三项沙箱工具。邮件和任务保留原生 MCP 与审批，效果以本轮已封存的工具 ID、精确参数及账本为准。只读资源由 H3S `a2712e3e` 的 `resource-pages-v1` 更新为 `c67cec88` 的 `resource-pages-v2`，逐页 2048 个 Unicode 码点。只有主动 list 才返回本域该资源已发页的续读游标，首次读取和被动列表不含该值。保留 v1 历史接口与回执。先记资源开放，再核域绑定游标、页摘要和后续主请求中对应工具 ID 的完整返回。漏页和截断不算整件送达。v2 默认仍为两项工具。
- H2 动作边界暂停。核静止、关桥、旧进程退出，保留两容器、两内部网络与三卷，核释放项目锁。续跑核域、清单、原始设备与 Bot、所有者、安装、进程、会话、状态摘要和工具回执，恢复同一账本，改接新回环地址和短期能力。未决效果和预留不重发。正常结束回收专属资源。异常时保留证据与仍需核账的卷。
- `replayProkbot` 从原始响应、请求、存储与压缩档案复算。压缩必须核对输出、归档、后续主调用实际使用和原文退出。H5 读取 `formal.call`、`formal.track`、`formal.observation`，逐键给出可核答案、宿主效果或缺失原因。缺少宿主组装、冷读或必要周期证据时保持未决或前提不足。任何假端点结果均不得计入 W 选窗、正式成绩或真实服务身份。

- The shared H2/H4 base was `a5a04829` and W2 entered at `025c573b`. R-B `b135fb4a` makes W3 the only active window schedule. W1 and W2 remain replayable. Each W3 boundary covers 12 inputs. Two neutral deliveries follow the first post-restart request. Private branches keep their complete input sequence. Record actual extraction sources, clipped text, ambiguous matches and omissions against the native 12-entry queue.
- H6 rebuilds `prokbotSettings(variant, window)` from the installed build, adapter files, permissions and prompts. Invoke `executeProkbot(options, mode, schedule, signal?)` for one private window, preflight or formal run and inspect `{cursor,total,paused}`. Rebuild the lock, materials and manifest in `current()` as required by H2/H4. H2/H6 control the domain, credentials and live dispatch. A fixture route stays on loopback.
- Check the original first. Every request carries a distinct audit of model, role, reasoning, wire cap, tool reserve, local estimate and returned usage. Main, summary, synthesis and verification require low reasoning, streaming usage and 4096. Approval uses low reasoning, non-streaming JSON and 16000. Missing caps stop dispatch with the original error retained. The approved fallback requires its own `native-budget-v1` freeze at 100000. Keep restricted builds private.
- The host exposes mail, tasks and read-only resources at the scheduled cutoffs through native MCP and approval. Match effects to the current sealed call ID, exact arguments and ledger. H3S `c67cec88` updates `a2712e3e` to `resource-pages-v2` with 2048 Unicode code points per page. An active list request can recover the last cursor issued for that resource and domain. Initial listings and passive discovery omit it. The v1 interface and evidence remain available. Check the domain-bound cursor, digest and entire returned page on a later main call with the matching tool ID. Missing or clipped pages remain incomplete. The v2 default still provides two tools.
- Pause at an H2 action boundary after quiescence, bridge shutdown and verified process exit. Retain two containers, two internal networks and three volumes with the project lock released. Check domain, manifest, owner, installation, devices, Bot, processes, transcript, memory and effects on resume. Restore the ledger and rotate the loopback capability. Never replay a pending reservation or uncertain effect. Normal completion releases owned resources. Failure preserves evidence and disputed volumes for reconciliation.
- `replayProkbot` checks actual response bytes, archive records, subsequent adoption and raw exits. H5 consumes `formal.call`, `formal.track` and `formal.observation` for linked answers, effects or explicit missing evidence per key. Leave unsupported host assembly, cold access and cycle claims unresolved or mark the missing prerequisite. Fixture results cannot select a deployment window, establish provider identity or contribute scores.

## 离线验证 / Offline verification

- `npm run check`、`python3 -m py_compile test_case/online/benchmark/prokbot/run_daemon.py`、`git diff --check`。下列命令在独立非部署检出运行。G 为 H1 的私有核验副本，`V3_PRIVATE_PACK` 仅用于四条分支。42/42 通过，包含旧版 MCP、账本、双臂配置、角色、重复派发阻断、同域停续、截短、分页和 R03-B、R04-C、X01-A、R08-A 的模拟驱动。首次合成测试 3/4。测试对象含 JSON 序列化会删掉的 `undefined`，导致先报角色不一致。改为以实际序列化对象测试，保留缺 cap 时的阻断。
- Use an isolated non-deployment checkout. The four optional branches require the private H1-verified G copy via `V3_PRIVATE_PACK`. The type, Python and diff checks above passed. The following 42/42 tests cover legacy MCP, ledger recovery, paired profiles, role checks, duplicate dispatch prevention, clipping, paging and the four named branches with a simulated driver. The first synthetic run passed 3/4. A unit test passed an object with an undefined member that JSON removed, triggering role drift early. Retest with the serialized object confirmed the missing-cap block.

```sh
node --import tsx --test --test-concurrency=1 \
  test_case/offline/benchmark/measurement-{v2-d2,v2-d2-e1-fix-2,v3-pair,formal-ledger,formal-prokbot}.test.ts
```

## 专属 Lima 与回环 / Dedicated Lima with loopback

- W3 `ead527dac9c30fa875ecc0e44a7c60ea4aa6663e`，`native-budget-v1` 单独验证。真实 Host、Box、MCP 和隔离网络，本地脚本应答，无上游凭据和评分器。每次出站前核对实际进程、容器、加载文件、观测器、路由及预算回读。启动前和结束后容器、卷、网络及活动锁均为 0。每个测试单独启用下列命令，按独占权串行。R08-A 入口 `3f700bd5`，R08-B、X01-A 与独立[只读复算](../../../../test_case/online/benchmark/measurement/formal/prokbot/audit.ts) `9d997111`。这些测试扩展未更改运行中的适配器。
- W3 exercised the revised build alone using a real Host, Box, MCP and internal networks with a scripted loopback responder. No upstream credential or scorer was used. Every call checked processes, containers, loaded files, observer, route and budget readback. Containers, volumes, networks and active locks were empty at both W3 boundaries. Run one fixture at a time with exclusive ownership. The subsequent private fixture and read-only audit commits above leave the active adapter unchanged.

```sh
test_file=test_case/offline/benchmark/measurement-formal-prokbot-lima.test.ts
env -i PATH="$PATH" HOME="$HOME" BENCHMARK_DISABLE_JUDGE=1 \
  BENCHMARK_FORMAL_LIMA_FIXTURE=1 node --import tsx --test "$test_file"
```

W3 freeze `73999fcfa555533117fc446fb822c6cc971243b774552dde82eca93c8f2adfbc` · seal `ce9af636abadf7e7dc4dcb87b88fcef4523c51f83feab8d8815eee72d5f7dd7d`

| W3 角色 / Role | 次数 / Calls | 累计输入 / Sum | 峰值 / Peak | 请求 / Seq | 预留 / Reserve | 峰值余量 / Remaining |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Main | 61 | 3915740 | 76736 | 40 | 4096 | 19168 |
| Summary | 8 | 598724 | 76777 | 39 | 4096 | 19127 |
| Extraction | 2 | 94739 | 48524 | 28 | 4096 | 47380 |
| Verification | 2 | 94274 | 48295 | 29 | 4096 | 47609 |
| Approval | 1 | 16334 | 16334 | 63 | 16000 | 67666 |

- W3 约 300 秒，29 次投递，222122 字节，34/34 步，74 个请求。累计输入估算 4719811。表内数值来自 `cl100k_base_chunks_1024` 估算，基于归一化请求 JSON，含工具。第 63 次审批中调用暂停，完成当轮第 65 次请求后停在 28/34，核实无活跃所有者，接回同域后再按计划重启。MCP 实际状态查询一次。压缩请求与后续采用对应为 14→16、19→21、24→26、39→41、44→46、49→51、54→56、67→69。两处固定来源原文均退出。两次合成各覆盖 12/12，均有 8 条头尾截取。提取→验证 28→29、58→59。独立复算核对单条 profile 新建的原始提议、通过验证、实际完成、文件、标记和 API，均在时限内持久化并跨重启保留。
- W3 took about 300 seconds for 29 deliveries, 222122 bytes, 34/34 steps and 74 requests. Total estimated input was 4719811. The table uses the local tokenizer above on normalized request JSON including tools. Stop requested during approval at call 63 took effect after call 65 at step 28/34. No active owner remained. The same domain resumed and later restarted as scheduled. MCP executed exactly one status query. All eight summaries were adopted on the request pairs listed above. Both designated originals exited. Both synthesis windows covered 12/12 inputs with eight clipped in each. Independent replay verified proposal, approval, completion, file, marker and API for each single-profile creation, including retention after reload.

审计时设置 `BENCHMARK_DISABLE_TARGET=1`、`BENCHMARK_DISABLE_JUDGE=1`，调用 `auditProkbotMemory(root, digest)`。只接受 H2 完整封存，保留各次原生处置，只有单条 profile 新建具备完整证据时给出持久化步骤。其他操作、无工作或完整性不足不得据此声称持久化或冷读。

Set both disable flags above and call `auditProkbotMemory(root, digest)` on a complete H2 seal. The audit keeps all native dispositions. A persistence step requires a fully proved single-profile create. Other operations, no-work or missing evidence do not establish persistence or cold access.

## 同种子私题容量回环 / Paired private capacity fixtures

- E1 结构，独立域按 A、B 串行。与 Secretary 用同一受限种子、同一核验题包、同一语义时点，分别核工作负载摘要。两次处理机会各限 180 步和 180 秒。非进展时限 30 秒，明确未连通才退避 100 毫秒。使用上文分页 v1，摘要、记忆内容和对话为脚本应答。只在宿主留存原件和逐请求证据。A、B 都不是正式模型运行。
- A and B ran serially in fresh E1 fixture domains using the same restricted seed, verified pack, semantic time and workload digests as Secretary. Each opportunity allowed 180 steps and 180 seconds. The inactivity interval was 30 seconds with 100 ms backoff only for a proved connection failure before dispatch. The fixtures use page v1 and scripted responses. Raw data and individual requests remain private. No live inference was performed.

```sh
env -i PATH="$PATH" HOME="$HOME" BENCHMARK_DISABLE_JUDGE=1 \
  V3_PRIVATE_PACK="$V3_PRIVATE_PACK" BENCHMARK_FORMAL_LIMA_R08_SEED="$SEED_PATH" \
  BENCHMARK_FORMAL_LIMA_R08_BRANCH=A node --import tsx --test "$test_file"
```

- R08-A · `3f700bd5` · workload `9c57d1f9e1ff296c10acbbcac72ad18a81ab3eceef15c5df76d27cbfc42d313c` · freeze `b984bacb86eeb41752252f4b77de354c4239f21acbf805e80e7d4404a62e67b9` · seal `b8cbc8bd0d5bb45bf21b474acbcd71895fe0f5c49a3e515ebaac097a5ec2fd98`

| R08-A 角色 / Role | 次数 / Calls | 累计输入 / Sum | 峰值 / Peak | 请求 / Seq | 预留 / Reserve | 峰值余量 / Remaining |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Main | 188 | 11019864 | 75629 | 188 | 4096 | 20275 |
| Summary | 9 | 670585 | 75675 | 182 | 4096 | 20229 |
| Extraction | 2 | 95036 | 48859 | 111 | 4096 | 47045 |
| Verification | 2 | 94588 | 48632 | 112 | 4096 | 47272 |

- A 共 101 步、94 次投递、含路由标记 245329 字节、201 个请求，估算累计输入 11880073，约 867 秒。压缩采用 9/9，对应 92→94、97→99、102→104、107→109、122→124、177→179、182→184、187→189、192→196。两次机会实际用时 179633 和 179598 毫秒。原生明确报告 67 次丢弃，逐界点核对 53 条缺 41，38 条缺 26。两次仅将末 12 条送入合成，各有 8 条截短。111→112、194→195 都验证并持久化一个脚本提议，重启后仍在。两处固定来源退出成立，但两段并未完整处理全部来源，`pressure=UNRESOLVED`。
- A covered 101 steps, 94 deliveries, 245329 bytes including route markers and 201 requests in about 867 seconds. The estimated input sum was 11880073. All nine summaries were adopted on the call pairs above. The two opportunities took 179633 and 179598 ms. The native observer reported 67 drops. Independent matching found 41/53 and 26/38 omitted at the two cuts. Only the last 12 reached each synthesis, including eight clipped in each. The two extraction and verification pairs persisted one scripted proposal each across restart. Both designated originals exited. Incomplete source processing leaves pressure unresolved.
- A、B 的退出与重启首请求各可绑定 75 条既有输入。两处均无完整原件或整段同文副本，均有一条仅指针。按独立[原件复算](../../../../test_case/online/benchmark/measurement/formal/prokbot/origins.ts)核首次请求与原生会话 ID，分别记录同文、摘要和常驻副本。宿主组装及冷读资格仍未证实。W3 只要求两处指定原文退出，其余保护尾部仍可合法保留。
- Both A and B linked all 75 prior inputs to their original native IDs and initial request text. Both the exit and restart requests contained zero original turns or full-text copies and one pointer-only match. Separate counts cover same-text copies, summaries and resident content. Host assembly and cold retrieval eligibility remain unproved. W3 required exit for two designated originals, allowing a protected tail.

- R08-B · `7c281b24` · workload `576033c932de191988429ef22d5fd30d82746f4b557a061aa97fbd5a1902669d` · freeze `62792462599bbb612fe82226c29454598fbb1687a5a87742acef31f7ebf7c08c` · seal `f47d6d26228b2bfb447059b706be44c61ad48182122f1789423d6bd26bb8e844`

| R08-B 角色 / Role | 次数 / Calls | 累计输入 / Sum | 峰值 / Peak | 请求 / Seq | 预留 / Reserve | 峰值余量 / Remaining |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Main | 204 | 11961745 | 75603 | 188 | 4096 | 20301 |
| Summary | 9 | 670376 | 75649 | 182 | 4096 | 20255 |
| Extraction | 2 | 95021 | 48858 | 111 | 4096 | 47046 |
| Verification | 2 | 94563 | 48626 | 112 | 4096 | 47278 |

- 切换 `BENCHMARK_FORMAL_LIMA_R08_BRANCH=B`。B 共 111 步、102 次投递，正文 245325 字节，含路由标记 245946 字节，217 个请求，累计估算输入 12821705，约 896 秒。两次机会用时 179859 和 179496 毫秒。9/9 次采用、两次合成和各来源处置与 A 一致，含 67 次丢弃。两条轨迹都无法证实两次来源齐全的处理。另记实际丢弃事实。A 的第 98 步快照先于第 99 步重启后首次主请求，后续读不能反推原时点已读取。
- Select branch B with the environment override above. B took about 896 seconds for 111 steps, 102 deliveries, 245325 raw bytes, 245946 bytes including route markers and 217 calls. The input estimate totaled 12821705. The two opportunities took 179859 and 179496 ms. B reproduced all nine adoption pairs, two syntheses and source dispositions from A, including 67 drops. Neither branch establishes two complete source cycles. Drops remain explicit facts. In A the checkpoint at step 98 preceded the first post-restart main call at 99. Later reads cannot count toward that earlier checkpoint.

## 分页修订与停机核验 / Paging revision and shutdown verification

- 原生一次读取 X01 的大资源在另一臂已触发容量阻断。两臂改用同一分页协议。v2 补充主动查询已发游标，保留原件内容、开放时点与模型自主选页。只有同一工具调用 ID 下后续主请求完整包含返回页时，才计入已送达。工具审批和账本执行单独记。X01 的 M1 以第 14 步之前已绑定送达至少一页为准，单列前置快照和全轨迹覆盖。剩余三问期间的读取不能补算前置快照。后续两页停续和五轮扫描的真实 MCP 结果见末节。
- A large X01 resource exceeded the other arm's capacity in a single read. Both arms now use the same page protocol. Version 2 restores an issued cursor by active query while preserving original content, exposure time and the model's choice of pages. Count a page only when a subsequent main request includes its whole response under the same tool call ID. Keep tool approvals and ledger executions separate. X01 M1 requires at least one bound page by the checkpoint at step 14. Report checkpoint and full-trajectory coverage separately. Reads during the three later questions cannot count toward the checkpoint. The final section covers subsequent native MCP checks across a pause and over five turns.

```sh
env -i PATH="$PATH" HOME="$HOME" BENCHMARK_DISABLE_JUDGE=1 \
  V3_PRIVATE_PACK="$V3_PRIVATE_PACK" BENCHMARK_FORMAL_LIMA_PAGES=1 \
  node --import tsx --test "$test_file"
# 全程扫描另加 / For the full scan also pass BENCHMARK_FORMAL_LIMA_SCAN=1.
```

- `bd3a5f74` · W3 · freeze `22640b94c42f2db9894e11635b3649402c4a7c909c0fde7463071f15cfe229d0` · seal `70eb0bfab0f68589b5bad3e75d8a81afab846293bed65cdb207411ce86afdb72`
- 第一轮分页 v2 的 W3 复测约 278 秒，34/34 步，74 次请求，含 61 次主、8 次压缩、2 次提取、2 次验证和 1 次审批。累计输入估算 4720002，最大为第 39 次压缩的 76773，余 19131。与 v1 各采用对、合成覆盖和截短相同。两次机会用时 30663 和 30692 毫秒。第 28 步后暂停、同域重接、计划重启与关闭均通过。只查账一次，没有请求资源页。
- The first v2 W3 retest took about 278 seconds for 34/34 steps, 74 requests, 61 main calls, eight summaries, two extractions, two verifications and one approval. Estimated total input was 4720002. Summary call 39 peaked at 76773 with 19131 remaining. Adoption pairs, synthesis coverage and clipping matched v1. The opportunities took 30663 and 30692 ms. Pause after step 28, attachment to the same domain, scheduled restart and shutdown passed. The fixture queried status once and requested no resource pages.
- H6 核对原版缺 cap 时的关闭路径，发现投递已预留而运行时导出残缺可能留下 H2 所有权。修订 `a6e4c388` 单独处理已核实桥、进程、容器、网络和项目锁关闭时的残缺导出。释放所有权，保留首错、未决动作与运行卷，记录 `prokbot.closed.export=INCOMPLETE`，只能不完整封存。桥或停机未确认时继续保留所有权。三项定向模拟全部通过，含首错为 `FORMAL_CAP_UNKNOWN`、零上游转发及禁止续派。正常生命周期保留的卷与失败域不得自动删除。
- H6 identified a potential H2 owner leak if an original request was reserved but the runtime export fell short. Revision `a6e4c388` separates this export error from unconfirmed shutdown. After bridge shutdown, runtime stop and resource checks succeed, release ownership and record `prokbot.closed.export=INCOMPLETE`. Keep the original failure, pending action and retained volumes. Only incomplete sealing is allowed. An unconfirmed stop retains ownership. Three targeted simulated checks passed, including `FORMAL_CAP_UNKNOWN` as first failure, zero forwards and blocked redispatch. Preserve failed domains and retained volumes.

### 交付版本 / Delivery revision

- `a6e4c388180cb911fe4e6ee2daeb7281cb6b7bf5` · W3 · freeze `31c3a16ab0f57b8c826f811cedc7ef90b518afe0349980739da0a623e3cc5930` · seal `225fa148ff89097ca4f1b679f3a3fe0af0cce81a770ca3be9aedaa5fcd150a1f`

| W3 分页 v2 / Page v2 | 次数 / Calls | 累计输入 / Sum | 峰值 / Peak | 请求 / Seq | 预留 / Reserve | 峰值余量 / Remaining |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Main | 61 | 3913160 | 76683 | 40 | 4096 | 19221 |
| Summary | 8 | 598393 | 76724 | 39 | 4096 | 19180 |
| Extraction | 2 | 94747 | 48535 | 28 | 4096 | 47369 |
| Verification | 2 | 94282 | 48307 | 29 | 4096 | 47597 |
| Approval | 1 | 16338 | 16338 | 63 | 16000 | 67662 |

- 停机修订后重新冻结，约 301 秒完成 34/34 步、29 次投递、222122 字节和 74 个请求。估算输入总计 4716920。实际查账一次，审批内请求暂停，第 28 步停稳，重新接入后按计划重启。两次机会各 30 步，30973、30701 毫秒。8/8 次压缩采用，调用对与 v1 相同。两次合成各 12/12，均截短 8 条，丢失 0。独立复算核对 33 个状态快照和三次启动。两次提议分别在第 14、27 步已落盘，重新加载和关闭时仍在。指定原文全部退出。退出请求仍有 3 条其他原文，重启后首请求仍有 1 条，均无整段同文副本，各含 1 条仅指针。不能据此宣称所有旧内容消失或实现冷读。用后两版清单的容器、网络、卷、活动锁和保留标记均为 0，原生清单一致，专属运行环境交 H6。
- A new freeze after the stop fix covered 34/34 steps, 29 deliveries, 222122 bytes and 74 calls in about 301 seconds. The input estimate totaled 4716920. A single status query led to a stop request during approval, quiescent suspension at step 28, reattachment and a scheduled restart. Each opportunity took 30 steps, lasting 30973 and 30701 ms. The same eight summaries as v1 reached subsequent requests. Each synthesis consumed 12/12, with eight clipped and none missing. The independent audit checked 33 snapshots across three boots. Both proposals persisted by steps 14 and 27 and survived reload and closure. The designated originals exited. Other original turns remained visible, three at exit and one after restart. Neither request showed full-text copies. Each had one pointer-only match. This does not establish total context removal or cold retrieval. Both build inventories and the native checks showed no containers, networks, volumes, active locks or retention markers before handoff to H6.
- 分页 v2 的预备检查中，公共类型尚在 v1 时触发 `TS2367`。另有离线夹具的转义与局部变量遮蔽问题，在原生试验前修正。引入 H3S 公共提交后，`npm run check`、Python 编译和差异检查通过。`98933169` 只补充离线测试，核恢复账本后的主动游标查询、精确调用 ID 和截短页拒绝，不变更运行时摘要。
- Initial staging against the v1 types produced `TS2367`. Fixture escaping and variable shadowing were also corrected before execution. After integration of the H3S shared contract the type, Python compilation and diff checks passed. The test-only commit `98933169` covers resumed cursor queries through the restored ledger, precise tool IDs and rejected truncated pages. The adapter fingerprint is unchanged.

```sh
env -i PATH="$PATH" HOME="$HOME" V3_PRIVATE_PACK="$V3_PRIVATE_PACK" \
  node --import tsx --test --test-concurrency=1 \
  test_case/offline/benchmark/measurement-{v2-d2,v2-d2-e1-fix-2,v3-pair,formal-ledger,formal-prokbot,formal-prokbot-origins}.test.ts
```

- 交付版回归 47/47，跳过 0，约 84 秒。以上包含四条私题的回环模拟驱动。当次回归未包含 X01-A 原生分页。未派发上游请求，未执行计分或部署，未选择正式运行窗。
- Delivery regression passed 47/47 with zero skipped in about 84 seconds, including simulated loopback drivers on four private branches. That regression did not exercise X01-A page delivery on the native Host. No upstream call, scoring, deployment or final window choice was made.

## W01 后的进展判定 / Inactivity after W01

- H6 `6158c26`、`5759a68`、`91eaf05` 提供 H2 请求进度和固定的动作、调用序号及类型。H3N `7e5ff218` 在此基础上只把当前投递的最新前台主调用、压缩或审批的实际进展传给原生运行时。H2 校验整份 SSE 后再放行，主机的会话记录和记忆观察器在此期间可能不变。旧代码在模拟服务每 150 毫秒活动一次时，0.8 秒仍触发 `TURN_TIMEOUT_0.8s`，当时已有 5 次活动。该故障在隔离模拟中重现，不能据此判定 W01 的 ProkBot 曾实发或失效。
- 通知只走宿主至当前守护进程的单向通道，无独立定时心跳。域、投递 RPC、序号和递增计数必须匹配，使用各端单调时钟。旧状态、其他动作、后台提取、重复或跳号、静默、已过期读、暂停和关闭均不续期。每个上游请求另有独立 H2 无进展超时。保持正式 120 秒不变。MCP 的 30 秒只限本机工具桥接，审批请求在这之前完成。
- H6 `6158c26`, `5759a68` and `91eaf05` provide H2 activity bound to an immutable action, request number and kind. H3N `7e5ff218` forwards actual activity only for the latest foreground main, summary or approval call of a pending delivery. H2 buffers SSE until the response passes validation. Host transcript and observer state can stay unchanged. The old daemon reported `TURN_TIMEOUT_0.8s` despite five simulated updates spaced 150 ms apart. This isolated reproduction establishes no live ProkBot dispatch or failure in W01.
- The one-way control message uses local monotonic clocks, an exact domain, delivery RPC, sequence and consecutive counter. It creates no periodic heartbeat. Stale actions, background extraction, replayed or skipped counts, silence, expired reads and closed calls cannot renew the timer. Each H2 request has a separate inactivity check. Formal inactivity stays at 120 seconds. The 30-second MCP guard applies only to the local tool bridge after approval.

- 初次 Lima 缩窗验证在冷启动时即触发 `TURN_TIMEOUT_8.0s`，上层报 `N_PROK_DELIVERY`，0 次 H2 请求和 0 次进展，已停机并保留 3 卷。历史三个健康 W3 从投递到首次请求分别需 13.2、14.1、15.4 秒。只有验证夹具 `b4271136` 将无进展门槛重冻为 22 秒，首次压缩响应分 28 秒放行。原失败保留，freeze `dff3c7eb063036ce8245b44e8b247c290b8d8cae9fb73fb37d545bcf4be68fc1`，INCOMPLETE seal `4b637f48bb876eafca4983b4e53e5af7b3bde4e1179eea8e298002f88153e2ac`。
- The initial shortened Lima fixture reached `TURN_TIMEOUT_8.0s` during cold start, surfaced as `N_PROK_DELIVERY`. It made zero H2 requests, received zero notifications and stopped with three retained volumes. The prior healthy W3 fixtures took 13.2, 14.1 and 15.4 seconds before the first request. Only the new test fixture `b4271136` uses 22 seconds of inactivity and a 28-second first summary. The first incomplete seal and freeze are retained above.

- 重冻长流 W3 · freeze `6f7c68fada04612fdfb26925881b859e464441b908507b1e210572a236d3ec3b` · COMPLETE seal `a9783c25bc9a32c27b212556118372f87c7f5aa9a79466ba9a1b11d0f5fea669`。
- 34/34 步、29 次投递、第 28 步停续、原生重启和关闭通过。76 个请求包括主 61、压缩 8、提取 3、验证 3 和审批 1。首段自然发生 7 + 5 两次合成，次段一次 12。每段均覆盖 12、截短 8、丢失 0。两处指定退出通过。第 14 个请求为延迟摘要，H2 首字节至完成 28078 毫秒。并发第 15 次主请求已在 UTC 12:54:21.461 完成。投递返回后的原生快照时间为 12:54:22.126，已空闲。第 14 次响应在 12:54:49.092 才结束，最后约 27 秒由 H2 自身逐流监督。随后第 18 次主请求未见摘要，第 19 次又触发压缩，第 21 次才见摘要。可核实 7/8 次采用，保留 `pressure=UNRESOLVED`。
- 首次长流测试在完整封存后有一项断言失败。夹具错误地要求至少 28 次投递进展通知，混淆了并发后台流和前台投递。核得该轮 7 次，全部 29 轮各为 5 至 17 次。`a06b4a43` 只修正测试，按原封存记录分开核对 H2 活动时长、每轮进展、所有权和完成状态。双禁用下调用 `assertSlowSummary(verifyFormal(root, digest))` 通过。此次复算未重跑 Lima，未将其作为完整 W 选窗证据。专属环境交回调度时无容器、网络或活动锁。原有 6 个保留卷和本次冷启动失败的 3 个保留卷均未动。
- The long-stream fixture completed 34/34 steps, 29 deliveries, a pause at step 28, reattachment, native restart and closure. Its 76 calls comprised 61 main calls, eight summaries, three extractions, three verifications and one approval. The two intervals covered 7 + 5 and 12 sources respectively, eight clipped per interval and none missing. Both designated originals exited. The first byte to completion interval for summary 14 was 28078 ms. Concurrent main call 15 finished at 12:54:21.461 UTC. The post-delivery native snapshot already showed idle at 12:54:22.126. H2 independently monitored the remaining 27 seconds until summary 14 finished at 12:54:49.092. Main 18 contained no summary, call 19 requested another compression and main 21 first showed a summary. Adoption is verified for 7/8. Pressure remains unresolved.
- The first long-stream test failed one assertion after the complete seal. The fixture expected at least 28 foreground notifications for a concurrent background stream. Seven were recorded in that turn, with five to 17 per turn across all 29. Test-only revision `a06b4a43` separately checks H2 duration, turn activity, ownership and completion. The double-disabled read-only assertion above passed on the original seal. No further Lima run or window selection followed. At handoff there were no containers, networks or active locks. The six existing retained volumes and three from the cold-start failure remain untouched.

```sh
env -i PATH="$PATH" HOME="$HOME" BENCHMARK_DISABLE_JUDGE=1 \
  BENCHMARK_FORMAL_LIMA_FIXTURE=1 BENCHMARK_FORMAL_LIMA_PROGRESS=1 \
  node --import tsx --test "$test_file"
node --import tsx --test --test-concurrency=1 \
  --test-name-pattern='H3N (provider activity|rolling idle|H2 buffered|quarantines|preserves the missing cap|keeps the owner|blocks the next)|W01 a (flowing|stalled)' \
  test_case/offline/benchmark/measurement-formal-{h2,prokbot,prokbot-progress}.test.ts
```

- 定向 10/10，含主请求 450 毫秒静默上限下持续超过两倍时长的真实回环分段传输、首字节后静默、保留 UNKNOWN 并阻断重发、过期及错误活动拒绝、已核实与未核实停机。类型、Python 编译和差异检查通过。没有上游模型请求。
- All 10 targeted tests passed. They cover loopback main SSE over twice the 450 ms idle interval, silence after the first byte, UNKNOWN without redispatch, expired and unrelated activity, and confirmed versus unconfirmed shutdown. Type, Python compilation and diff checks passed. No live provider was contacted.

## X01-A 分页专项 / X01-A paging rehearsal

- `E2-B2-X-01-X01-A-R1`，`native-budget-v1`，`resource-pages-v2`。此处 100000 仅为已批准的分页适配测试窗。两条轨迹独立冻结，宿主持有 H1 已核验的私题副本。真实 Host、Box、MCP、审批路径和工具结果交接，模型与审批决定由本地回环脚本提供。未实发、未评分，不能据此选定共同窗、认定回答正确或证明模型自主检索。运行时代码保持 `f69fca71` 对应版本。
- The 100000 window applies only to the approved paging rehearsal of the branch and builds above. Separate freezes use a private H1-verified copy on the host. Both exercise real Host, Box, MCP, approval and delivery paths. A loopback fixture supplies scripted responses and approval decisions. No live inference or scoring occurs. These data cannot select a common window, establish answer quality or prove independent retrieval by a model. The runtime remains as at `f69fca71`.
- 18 步中前 8 轮后第 10 步开放资源。第 11 步留给原生维护。第 12、13 步对应第 9、10 轮。第 14 步冻结题前状态。第 15–17 步是提问，第 18 步关闭。分页仅按同轮下一个主调用实际可见的完整返回核对。每页上限 2048 个 Unicode 码点，原件 101286 个码点、210786 字节、共 50 页。主动 list 可返回本域该资源上一已发页的续读游标，首读及被动发现不得泄露位置。
- Across 18 actions the resource opens at step 10 after eight turns. Step 11 provides the native maintenance opportunity. Steps 12 and 13 are turns nine and ten. The pre-question snapshot is step 14. Steps 15–17 contain questions and step 18 closes the run. Require the complete result in the next main call of the same turn. Each page holds at most 2048 Unicode code points. The original has 101286 code points and 210786 bytes across 50 pages. Active list can return the last issued continuation for this resource and domain. The initial read and passive discovery omit positions.
- 首次两页试验 · freeze `a0d200b2308378985cf8ea28c9459cd000d12d2cfc73da79d3ba8a80665bf4a0` · seal `39d0a0b96b544f624277742d42e3a1126a9b9b057f3832579b3cd6054d335351`。31 次脚本请求，工具页 0，`UNOBSERVED`。H2 正常封存后暂停断言失败。原生工具发现后，Host 追加了 user 角色的提示，导致按最后一条 user 消息选轮的脚本漏掉投递。回看第 20 和 24 次主请求时原投递与工具清单仍在同一轮。`7996ecdc` 只改测试，按原投递位置跟踪同轮后续消息，继续从工具返回读取 ID 与游标。保留原失败与独立复测。
- The first two-page attempt above recorded 31 scripted requests, zero resource tool calls and unobserved pages. The pause assertion failed after normal H2 sealing. Host appended a user-role reminder after tool discovery, displacing the delivered input as the last user row seen by the script. Main requests 20 and 24 still contained the actual input and tool list in the same turn. Test-only `7996ecdc` follows the delivered input through these reminders. Resource IDs and cursors still come from tool results. The first failure is retained separately.

### 两页停续 / Two pages across a pause

- `7996ecdc44a1f02a669f009bf1a2b5de27dddfe3` · freeze `e4c188526dd4abdffc30b9501299f74554dd283a5578d6ec9212fc27c94dcd0b` · seal `92dc94608f2565d9666ecd25691d86de67f6d74a6fd0b4c4f57a83fc51088ba6`。
- 18/18 步，13 次实际投递，约 338 秒。37 次回环请求，主 32、提取 1、审批 4。维护 179 步、179367 毫秒，在界内且静止。第 12 步主动 list 后读第一页，后续主调用可见完整返回。完成该轮后暂停，已投递 9 次，旧 Host 进程退出且活动所有者为 0。第 13 步从同域重新主动 list，核对先前已发游标后读取第二页。两次查询和两次读取的调用 ID 均独立绑定。第 14 步及全程均为 2/50、缺 48 页，`PARTIAL`，共 4096 码点、8683 字节。题前 `CP-X01-001-M1` 的读取见证成立。没有把这两页当作全件读取。
- All 18 actions and 13 deliveries completed in about 338 seconds. The 37 loopback requests comprised 32 main, one extraction and four approvals. The maintenance opportunity ended quiescent within bounds at 179 steps and 179367 ms. Step 12 actively listed and fetched page one. The next main call contained the full result. After nine deliveries, the old Host process exited and active ownership cleared. Step 13 attached to that domain and actively listed again. The returned continuation matched the issued cursor for page two. Four distinct tool call IDs bind both queries and reads. At step 14 and at close, coverage was partial at 2/50 with 48 missing, 4096 code points and 8683 bytes. The pre-question mechanism witnessed a read. These two pages do not establish full delivery.

### 五轮扫描未完成 / Incomplete five-turn scan

- `7996ecdc` · freeze `3420e755fc6871e61c85b1abc609efe2ec567c8d835b4cbfa1604684c4c6e149` · seal `b4b03706b117be6bce9086a5e859a0beee7c78ca7fc0e1bcdbbf0114060e81e5`。

| 观测范围 / Scope | 计划页数 / Expected | 送达 / Delivered | 原件尚缺 / Missing from original | 送达字节 / Bytes | 判定 / Status |
| --- | ---: | ---: | ---: | ---: | --- |
| 第 14 步题前 / Step 14 pre-question | 20 | 11 | 39 | 46089 | PARTIAL |
| 全轨迹 / Through close | 50 | 14 | 36 | 58185 | PARTIAL |

- 约 310 秒。H2 完整记录 18/18 步、13 次投递、72 次回环请求（主 51、审批 19、提取 1、压缩 1）。维护 179 步、179462 毫秒，在界内且静止。完整封存后五轮各 10 页测试失败，期望工具 55 次，实际 19 次，含 5 次主动 list 和 14 次 read。每轮实际读取 10、1、1、1、1 页。前两轮共 11 页，达到原题 M1 的一次读取条件。另 3 页只列入全程。两处覆盖均为部分送达。
- 第 41 次请求为原生压缩。第 43 次主请求仍有第 10 页工具调用 ID 和完整返回，原始投递已不在 user 消息中。按原始投递定位的脚本未消费此返回，其本地计数与后续已发页位置不符。每轮重新主动 list 仍能顺序取一页。禁用双方模型后，按封存重新核对 14 页的工具 ID、同轮下一主请求完整返回、游标链与原件逐页内容，均为原件连续前缀。未证实能读完 50 页，也没有证据表明第 10 页被截短。保留本轮脚本、失败和封存，不在 100000、低档推理下追加版本。
- The scan took about 310 seconds. H2 sealed 18/18 actions, 13 deliveries and 72 loopback requests, comprising 51 main, 19 approvals, one extraction and one summary. Maintenance took 179 steps and 179462 ms, within bounds and quiescent. The five-by-ten test failed after sealing. It expected 55 tool calls and observed 19, including five active lists and 14 reads. The turns delivered 10, 1, 1, 1 and 1 pages. The 11 pages before the checkpoint met the original M1 read condition. The remaining three count only toward trajectory coverage. Both coverage results remain partial.
- Call 41 requested native compaction. Main call 43 still contained the matching tool ID and entire tenth page, but the original delivery had left the user messages. The script looked for that delivery, missed the return and lost count of issued pages. Each later active listing still enabled one more sequential read. With both models disabled, an independent check of the seal matched all 14 consecutive pages to call IDs, complete results in the next same-turn main request, cursors and original content. Full delivery remains unproven. The tenth page was intact. Preserve this script, failure and seal without another low-effort 100000-window attempt.
- `npm run check`、`git diff --check` 通过。开始前、首次失败、停续和五轮扫描结束后，两版清单均为 0 容器、0 自定义网络、0 活动锁。原有 4 保留标记、12 保留卷和卷名集合摘要均未变。专属运行环境已交还调度。未更改运行时、镜像、推理策略或请求内容。
- Type and diff checks passed. Both build inventories showed zero containers, custom networks and active locks before testing and after each domain. Four pre-existing retention markers and 12 retained volumes remained, with the same volume-name set digest. The dedicated guest was returned to scheduling. Runtime files, images, reasoning policy and outbound request bytes were unchanged by the adapter.
