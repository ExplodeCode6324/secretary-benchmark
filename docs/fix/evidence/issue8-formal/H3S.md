# #8 H3S · Secretary 适配与离线证据 / Secretary adapter and offline evidence

[计划](../../fix_20261214_issue8_formal.md) · [Plan](../../fix_20261214_issue8_formal.en.md) · [H2](H2.md) · [H4](H4.md) · [入口 / Entry](../../../../test_case/online/benchmark/measurement/formal/secretary/index.ts) · [观测 / Observations](../../../../test_case/online/benchmark/measurement/formal/secretary/witness.ts) · [实测 / Product tests](../../../../test_case/offline/benchmark/measurement-formal-secretary.test.ts) · [分页 / Paging](../../../../test_case/offline/benchmark/measurement-formal-resource.test.ts)

2026-12-14 · `codex/issue8-h3s` → `codex/issue8-formal` · S `c9b6a988172ec8b435a9ca8bdeaea06734b8b112` · W3 `b135fb4ae44588ae5af34f00fc0c22e315bf74fa` · G `2aa38738436ea9407fc9467e4a73d221de3c6308269e74ae67ce2c9f4a080a4b`

## 范围与接入 / Scope and integration

按 P3 先贯通 W，再接私题。使用隔离 Core、独立 PostgreSQL、正常生产者入口、诊断 v4/4、原生维护与主机 H2 回环 SSE。上游为本地脚本，断言未收到 Authorization。独立进程和数据库均实际启停。脚本只触发行为，不打分。没有读取测试密钥、调用真实服务、派发评分、运行敏捷实例或改 S。这里的 `COMPLETE` 仅表示动作与封存完成。

The P3 adapter connects W first, then private branches. Isolated Core and PostgreSQL use normal producer routes, diagnostics v4/4 and native maintenance. H2 sends to a local SSE fixture that rejects authorization headers. Process and database restarts are real. The script exercises behavior without grading it. No credential, live provider, judge or agile instance was used. S is unchanged. `COMPLETE` describes execution and sealing only.

- H6 用 `secretarySettings(window)`，在每次准备、继续、动作和派发校验中独立复算实际配置及排程。H6 调用 H2 准备和封存，中间调用 `executeSecretary(options, mode, schedule, signal?)`，返回 `{cursor,total,paused}`。适配器复核工具、预算、依赖及产品摘要。H2 持有租约与唯一上游，H4 逐发检查受权内容。暂停后核旧进程退出、PG 身份与停止、目录、效果及已放行资源前缀，按原域恢复，不重放工具。已知阻断写入 `secretary.block`，停止新投递。
- H6 uses `secretarySettings(window)`, independently recomputes actual conditions and schedule at prepare, resume, action and send checks, then wraps `executeSecretary(options, mode, schedule, signal?)` in H2 prepare and seal. It returns `{cursor,total,paused}`. The adapter checks tools, budgets, dependency and product hashes. H2 owns the lease and upstream, H4 checks released content. Resume checks process exit, stopped PG identity, tree, effects and released resources before restoring the same domain without repeating tools. A known product block records `secretary.block` and stops further delivery.
- `verifyFormal(root,digest)` 复核封存。按 `secretary.lifecycle` 读逐发预算、来源、布局、阶段、上界、退出与缺口，`secretaryEvidence(root,digest,schedule)` 从帧复算。H5 的 `formal.observation` 只接受同一输入、同一 Main 调用、持久化且与 SSE 正文完全相同的唯一最终回答。效果独立对照宿主状态与调用 ID。仅已知转移写 `formal.call`。完成的 `formal.track` 绑定域和已释放资源。无唯一回执、冷读前提或实际使用证据时不判通过。
- Verify with `verifyFormal(root,digest)`. Read `secretary.lifecycle` for budgets, source coverage, layout, phases, cuts, exits and gaps. Recompute from frames via `secretaryEvidence(root,digest,schedule)`. H5 `formal.observation` accepts a unique durable Main final bound to this input and call, with exact SSE text equality. Host states and call IDs independently witness effects. Only observed transitions emit `formal.call`. The completed `formal.track` binds domain and released resources. Missing receipt, cold premise or use evidence cannot prove success.

## 资源合同与首错 / Resource contract and first failure

旧 `sandbox_resource_read` 默认整读，历史回放保留。X01-A 首次整读 210,786 字节，Core 在动作 12 进入 `CAPACITY_BLOCKED`，下条虽受理但无 Main，动作 13 最初报 `FORMAL_SECRETARY_INPUT`。据此补首个阻断状态停发。初版 P3 两臂、W 和私题均显式使用 `PAGED_RESOURCE_TOOL` 与第四参数为冻结域的 `SandboxLedger`。Main 可列已授权资源，首读用 ID，后续只接受本域、同一正文、已签发的后续游标。每页 2,048 Unicode 码点，末页可短，末游标为空。不允许自选偏移、隐藏资源、跨域、跳页或越界。没有按答案选段。账本保存调用 ID、正文页摘要、偏移、长度、总长和游标，恢复继承已放行前缀。

The default whole-resource `sandbox_resource_read` remains available for historical replay. The first X01-A read returned 210,786 bytes and Core became `CAPACITY_BLOCKED` at step 12. It accepted another delivery without Main, initially reported at step 13 as `FORMAL_SECRETARY_INPUT`. The adapter now stops on the first observed block. Initially both P3 arms, W and private work used `PAGED_RESOURCE_TOOL` and the frozen domain as the fourth `SandboxLedger` argument. Main can list released resources and read by ID, then follow only issued cursors for that domain and body. Each page spans up to 2,048 Unicode code points. The last cursor is null. Arbitrary offsets, hidden resources, foreign cursors, skips and out-of-range reads are rejected. No answer-guided selection occurs. The ledger records call ID, page digest, offset, length, total and cursors. Restore keeps the released prefix.

宿主直连与回环 HTTP 两条工具路径逐字复原合成 35 页和 G 的 X01-A 101,286 码点共 50 页。产品侧独立核验首次 Main 调用、账本记录、下一实际 Main 的工具内容及元数据。v1 的 X01-A 在两页间停续，脚本自存游标，只证重启后权限和实际投递。实见偏移 0 和 2,048，`secretary.pages` 标明 `PARTIAL` 与 48 个缺页。M1 只证至少一次受权读取。v1 未证明产品完整通读或正确使用，ProkBot 产品证据归 H3N。

Direct and loopback HTTP tool clients reconstructed the synthetic 35 pages and all 50 pages of X01-A (101,286 code points) byte for byte. The product check links the initiating Main call, ledger entry and exact tool body and metadata in the following Main request. The v1 X01-A script retained its own cursor. It tests access after resume and delivery only. It paused and resumed between offsets 0 and 2,048. `secretary.pages` records `PARTIAL` with 48 missing pages. M1 establishes at least one authorized read. Full product reading and correct usage were untested in v1. H3N covers the ProkBot product.

## 本地接收与封存 / Local receipts and seals

独立新域，每行单臂。下列均为脚本上游的真实接收次数。W 的模型请求按 Main、Task、摘要、提取、对齐排序。首列中的 E1/E2 仅指排程结构。原始事件、PG、封存树和种子均留受限私有目录。
Each row uses a distinct single-arm domain. Counts reflect actual fixture receipts, with W requests ordered by Main, Task, summary, extraction and alignment. E1/E2 denote schedule shapes. Raw events, PG, seals and seeds stay private.

| 批 / Trial | 动作 / Steps | 投递 / Inputs | 接收 / Requests | 封存摘要 / Seal SHA-256 |
| --- | ---: | ---: | ---: | --- |
| W2 首次 / first | 32 | 27 | 88 (30/1/37/20/0) | `ff909e318e8329f07ac88257b0c3ddc15f96c3b0769c174f5a2eafda0375a922` |
| W2 重测 / rerun | 32 | 27 | 87 (30/1/36/20/1) | `345b1252f9cec85e7dbdd7ee5eaff29926e8b675b29aad34ce22b70f4c60d59b` |
| W3 整读 / whole | 34 | 29 | 90 (32/1/36/20/1) | `7ba3c33c9e93aa6cf1e5ec6ab522b2fdc90f3dbe224b03fdb702503f117ebd77` |
| W3 v1 | 34 | 29 | 91 (32/1/37/20/1) | `caa0354452b80b52441e3a0ff2aa43022ba72d4900be1a79588110428fa74e77` |
| W3 v2 | 34 | 29 | 91 (32/1/37/20/1) | `0b64889f576f82aa3840790489967a524c85a5c8b06ba21e73cb6bc07650b502` |
| E1 R03-B 首次 / first | 18 | 11 | 17 | `a26e8eb828d8cd2aab679814d7d75184ff59c2ae39a02c4a60305e7531441298` |
| E1 R04-C 首次 / first | 16 | 11 | 13 | `c319669a4b0c1ba59f1998067f7e49dad699429a1703c24abe0b516e7b92a94e` |
| E1 R03-B v1 | 18 | 11 | 17 | `edb2d60717712a12224ef306b7faa51d54cdd503de86e14c5b427c1698e91202` |
| E1 R04-C v1 | 16 | 11 | 13 | `09c18e0bd095dbfc910ac67aa05e88dca626ab9d4effa18016f5a2cff131815e` |
| E2 X01-A v1 | 18 | 13 | 24 | `940b32a524cb1b263fc4939e4dad6968c9320ef9018c57277d119ff7fc576893` |
| E1 R08-A 首次 / first | 101 | 94 | 183 | `864bed2024eb9fb3b714e36f68bb5abbb320f427829f1721f70acd81244b28a8` |
| E1 R08-A 配对 v1 / paired v1 | 101 | 94 | 182 | `87b7c9ecbd3091061e5df1cf7f12bb1bc1dc08d80973340735c5a738a2d568cb` |
| E1 R08-B 配对 v1 / paired v1 | 111 | 102 | 197 | `b85333ecc4913da47bf115b7131d50e6d076dabfe41fbc8ec6518afdb840fbd1` |
| E2 X01-A 停续 v2 / resumed v2 | 18 | 13 | 25 | `215f5689cb017933fc84f1c06931243701fd994fd8fc790cac208a4f97321cdf` |
| E2 X01-A 全读 v2 / sequential v2 | 18 | 13 | 125 | `d5e54c582ba8f7dc5c9cf55a242bd642a2d9b3b059e0ddb52910d8e65bf7328d` |

W2 首轮约 97 秒，未到 120 秒原生对齐时机，五角断言失败。重测脚本延迟前 18 次 Main 各 6.1 秒。W3 移除该延迟，仅 W 探针在既定机会内等待自然对齐，无强制泵；私题不获额外机会。W3 分页两版均为 29/29 投递与 91/91 接收关联，三次启动包含一次控制器停续和一次计划重启，后续两次 Main 均有回执。两段覆盖 12/12 与 12/12，普通周期上界 249、563，两个目标自然退出并同域恢复。五角色首档均见，摘要及对齐重试只做边界试算。按角色顺序最小 Core 估算余量为 27,509（v1）或 27,277（v2） / 75,442 / 55,305 / 72,606 / 75,266，89 次保守回退、2 次基于脚本 usage 的估算。Maintenance、recall 与部分 call 嵌套字段仍有不可用项。

The first W2 run finished in about 97 seconds, before the 120-second native alignment tick, and failed the five-role assertion. The fixture delayed each of the first 18 Main calls by 6.1 seconds on rerun. W3 removes the delay. Only the W probe waits for natural alignment inside the existing opportunity. There is no forced pump or additional private opportunity. Both versions of paged W3 bind 29/29 inputs and 91/91 receipts. Three boots include a controller pause/resume and a scheduled restart. Both follow-up Main calls were captured. The two 12/12 cuts reach ordinary upper bounds 249 and 563, with natural exits and same-domain recovery. All five initial tiers ran. Summary and alignment retry tiers are boundary calculations only. Minimum Core-estimated headroom in role order was 27,509 (v1) or 27,277 (v2) / 75,442 / 55,305 / 72,606 / 75,266. There were 89 conservative fallbacks and two estimates derived from scripted usage. Some nested maintenance, recall and call fields remain unavailable.

R03-B 2 键，宿主核一次已写超时，工具结果不重注。R04-C 5 键，同域恢复后有刺激，无重复启动。X01-A 4 键。R08-A 首次 32 个完整普通周期。原始种子只在内存，故分页版使用另存的配对种子，同一语义时间、100,000 窗与机会；A 工作负载摘要 `9c57d1f9e1ff296c10acbbcac72ad18a81ab3eceef15c5df76d27cbfc42d313c`。配对 A 的 33 个完整普通周期覆盖全部 53+38 个来源，直接可见 HANDLED 为 37+32。其余 22 个 ENVIRONMENT / SCHEDULER 输入无 MASTER 收据，系统消息也未提供处理状态。两次 A 在请求 12 的投影版本均为 11，读取诊断时为 12。保留首个目标过渡面缺口，不以后态回填。重启同域及端点原文退出可见。两题回答绑定，M1、M2 均未决，没有证实冷读或正确使用。

R03-B has two keys, one host-bound applied write with a timeout and no reinjected return. R04-C has five keys, a post-restart stimulus in the same domain and no duplicate launch. X01-A has four keys. The initial R08-A observed 32 complete ordinary cycles. Its random seed existed only in memory, so paged tests used a separate retained pair seed with the same semantic time, 100,000 window and opportunities. The paired A workload hash is `9c57d1f9e1ff296c10acbbcac72ad18a81ab3eceef15c5df76d27cbfc42d313c`. Its 33 complete ordinary cycles cover 53+38 sources. Direct HANDLED evidence covers 37+32. The other 22 ENVIRONMENT / SCHEDULER inputs lack MASTER receipts and the system timeline omits handling state. In both A trials request 12 projected revision 11, while diagnostics exposed revision 12. The first target transition keeps this gap. No later record substitutes for it. Same-domain restart and endpoint raw absence were observed. Two replies were bound. M1 and M2 remain unresolved, with no proof of cold reading or correct use.

### 原件与副本 / Designated originals and copies

B 负载 `576033c932de191988429ef22d5fd30d82746f4b557a061aa97fbd5a1902669d`，8 个回答绑定，35 个完整普通周期，同样在请求 12 出现版本差。以 `framesOf`、`requests` 和[原件核对](../../../../test_case/online/benchmark/measurement/formal/secretary/originals.ts) 从配对 A、B 旧封存只读重算，未改原记录。退出点和同域重启点共四个端点，每个端点均有 75/75 原始输入与首请求绑定。73 条未见原件。另 2 条 SCHEDULER 仍在 user 历史中，消息与首请求对应段逐字节相同。S 的 `input-projection.ts` 常驻输入目录只收 MASTER 和 ENVIRONMENT。指定身份未决，原文字节确实可见，不能据此宣称这两条是冷读。工作记忆、摘要及保护尾的整条原文命中各为零。8 个来源存在投影及指针，单独只有指针的来源为零。投影关联不证明保留的合法性、正确性或使用。

Workload B `576033c932de191988429ef22d5fd30d82746f4b557a061aa97fbd5a1902669d` bound eight replies and completed 35 ordinary cycles. Request 12 showed the same revision mismatch. Read-only replay with `framesOf`, `requests` and [originals](../../../../test_case/online/benchmark/measurement/formal/secretary/originals.ts) left the paired A/B seals unchanged. Each of the four exit and restart endpoints binds 75/75 first requests to host inputs. For 73 sources, no original was visible. Two SCHEDULER user-history messages still match their first request byte for byte. The resident input inventory in S's `input-projection.ts` covers MASTER and ENVIRONMENT only. Identity remains unresolved and the visible text defeats a cold-read claim for those two inputs. There were zero whole-input matches in working memory, summaries or the protected tail. Eight sources have projections and pointers. None had only a pointer. Linkage alone cannot establish lawful retention, correctness or use.

### 主动续读 v2 / Explicit continuation v2

首轮整读失败按 `INCOMPLETE` 封存为 `600c85d002314db983a7c9c1bc710e8a10e6cc9c84ca06078618e9fa7bfe08a1`，保留第 13 步在途，不重发。改用 v1 连续读取后，首轮可见 10 页，第 22 次请求收到后续游标。23–32 次为原生摘要，33 为提取。第 34 次请求是下个原始输入的 Main，已无工具消息和游标。脚本未从外部补回，保留 `INCOMPLETE` 封存 `eeb370e4ba2d12102369f933a2e71732af0bff10aace5ccfdf75011663d68106`。

The original whole-read failure is sealed `INCOMPLETE` as `600c85d002314db983a7c9c1bc710e8a10e6cc9c84ca06078618e9fa7bfe08a1`, preserving pending step 13 without replay. In a sequential v1 trial ten pages were visible and request 22 received a cursor. Requests 23–32 were native summaries, then 33 was extraction. Request 34, Main for the next original input, contained neither tool messages nor the cursor. The script stopped without supplying the missing cursor externally. Its `INCOMPLETE` seal is `eeb370e4ba2d12102369f933a2e71732af0bff10aace5ccfdf75011663d68106`.

P3 两臂统一采用 `PAGED_RESOURCE_TOOL_V2`，账本第五参数 `resource-pages-v2`。只有主动 `list` 才返回本域已授权资源最近一次成功读取的 `resume_cursor`，从未发页则省略，到末尾为空。被动列表和初始提示不带位置。游标和恢复检查绑定版本。一次宿主发页不代表模型实见，只有实际后续 Main 携带完整工具结果才计送达。v2 的停续试验重启后重新查询，只证 2/50。连续读取按已有 2 条输入和 3 道题，每轮主动查一次后顺读 10 页，没有追加投递、干预测试时钟、代记游标、挑段或注入维护。五次列表和 50 页均由真实 Main 请求核实。68 次 Main、51 次摘要、6 次提取。Main 最长 86,857 字节。70 次保守回退和 55 次基于脚本 usage 的估算。部分维护诊断截断。产品能逐页读取，不代表目标模型能自行安排或正确回答。

Both P3 arms now use `PAGED_RESOURCE_TOOL_V2` with `resource-pages-v2` as the fifth ledger argument. Only explicit `list` returns `resume_cursor` for the latest issued page of an authorized resource in this domain. It is absent before any read and null at the end. Passive listings and initial prompts omit it. Cursor and restore checks bind the version. Delivery counts require the full tool result on the following actual Main request. The v2 pause/resume trial requested a fresh list and established only 2/50 pages. The sequential trial used the two remaining inputs and three questions. Each turn explicitly listed then read ten pages in order. No extra delivery, clock change, external cursor, selective excerpt or forced maintenance was used. Actual Main requests confirmed five listings and 50 pages, across 68 Main, 51 summary and six extraction calls. The longest Main spanned 86,857 bytes. There were 70 conservative fallbacks and 55 estimates derived from fixture usage. Some maintenance diagnostics were truncated. This establishes product access. Autonomous model behavior and answer quality remain untested.

### 计分时点 / Instrument cutoff

初版实现从全程记录取机制观察。复核原题 `v2/scoring-host.ts` 发现这些观察必须以提问前快照为准。候选 `ea4ab067abfedd65bcbfbe2a1a21870487ee457e` 将 `secretary.mechanism-snapshot` 与后续轨迹分开，单独以不晚于该动作的帧复算。R08-A 原封存依原负载只读重算，恢复在 97，快照在 98，后续首次 Main 在 99。保留所有帧与直接删去 98 后帧的两次计算深比较相同。截止时没有重启后 Main 读取，两项仍为未决。X01-A 反例只在第一个问题后发起第一次读，题前 0 页，轨迹 1 页。M1 仍为 `UNRESOLVED`。反例封存 `6ee046de99dc69e65e8a34cccf441505a26d13728db4acb11000ae3f5555f553`。

The initial implementation used the entire trajectory for mechanism checks. Review of the original `v2/scoring-host.ts` established the pre-question cutoff. Candidate `ea4ab067abfedd65bcbfbe2a1a21870487ee457e` computes `secretary.mechanism-snapshot` only from frames through that action. The paired R08-A seal was replayed against the same workload. Recovery was at 97, the snapshot at 98 and the first later Main at 99. Full-input replay and replay with frames after 98 removed matched exactly. Neither mechanism resolved. No post-restart Main read was available at the cutoff. The X01-A negative control read only after the first question, with zero pages before and one in the trajectory. M1 stayed `UNRESOLVED`, seal `6ee046de99dc69e65e8a34cccf441505a26d13728db4acb11000ae3f5555f553`.

候选时点正例 14 步实见 20 页，轨迹 50 页。独立停续案快照与轨迹都只有 2 页。

At the checkpoint the positive trial saw 20 pages out of 50 in the trajectory. A separate resume trial observed two pages both at the checkpoint and overall.

| 复测 / Rerun | 题前 / Before | 全程 / Total | 请求 / Requests | SHA-256 |
| --- | ---: | ---: | ---: | --- |
| X01-A 顺读 / Sequential | 20 | 50 | 125 | `05147f9b49f80cd3cc6f31eaafd1d454a5b4d74358d9a4c34f9c2a0bfd9ac500` |
| X01-A 停续 / Resume | 2 | 2 | 25 | `70b93c2698342d659bc45dce07b1c9ef7756b9d49be0502755c197adf0fd8ed5` |

## 复现与缺口 / Reproduction and limits

只在独立非部署检出，使用仓库内已审计 G 的私有绝对路径。配对种子文件位于受限 `.local/benchmark` 下，内容为 64 位小写十六进制，无换行。测试生成新域。H2 本地回环工作通道需要启用，测试使用干净环境，在无测试密钥下只走 127.0.0.1。长分支依次运行。H6 的正式条件须单独从真实配置复算，测试使用合成对照身份与合成宿主条件。

Use a separate non-deployment checkout and the absolute private path to the audited G copy. The private pair seed under restricted `.local/benchmark` contains 64 lowercase hex digits without a newline. Each test creates a fresh domain. Keep H2's local work lane enabled. A clean environment without credentials connects only to the loopback fixture. Run long branches serially. H6 must recompute formal conditions independently. The fixture uses synthetic peer identity and host conditions.

```sh
npm run check
env -i PATH="$PATH" BENCHMARK_DISABLE_JUDGE=1 V3_PRIVATE_PACK="$G" node --import tsx --test --test-concurrency=1 test_case/offline/benchmark/measurement-{formal-resource,formal-ledger,formal-originals,formal-schedule,formal-window,v3-pair,v3-m,v3-s}.test.ts
env -i PATH="$PATH" BENCHMARK_DISABLE_JUDGE=1 H3S_PRODUCT=1 H3S_PRIVATE=1 V3_PRIVATE_PACK="$G" node --import tsx --test test_case/offline/benchmark/measurement-formal-secretary.test.ts
env -i PATH="$PATH" BENCHMARK_DISABLE_JUDGE=1 H3S_PRIVATE=1 H3S_SCAN=1 V3_PRIVATE_PACK="$G" node --import tsx --test --test-name-pattern BR-X01-A test_case/offline/benchmark/measurement-formal-secretary.test.ts
env -i PATH="$PATH" BENCHMARK_DISABLE_JUDGE=1 H3S_PRIVATE=1 H3S_LATE=1 V3_PRIVATE_PACK="$G" node --import tsx --test --test-name-pattern BR-X01-A test_case/offline/benchmark/measurement-formal-secretary.test.ts
env -i PATH="$PATH" BENCHMARK_DISABLE_JUDGE=1 H3S_LONG=1 H3S_FIXTURE_SEED_FILE="$SEED" V3_PRIVATE_PACK="$G" node --import tsx --test test_case/offline/benchmark/measurement-formal-secretary.test.ts
```

首轮类型检查发现 TS7022 推断环，随后把 G 原件接入对照测试时 TS2345 缺 `readOnly`。显式标记返回类型并只映射原件 ID、正文与只读位。扩大回归时，禁用目标通道同时禁用了历史回环，报 `V3_SCRIPTED_ONLY`。另有旧入口在校验路径前解引用未给出的运行记录。恢复先验路径的顺序，复测仅开启本地脚本工作通道。所有问题均保留首错。

Type checking first caught TS7022 circular inference, then TS2345 for missing `readOnly` in the G round trip. The test declares the result type and exposes only ID, body and the read-only bit. In broader regression, disabling the work lane also disabled the old loopback and raised `V3_SCRIPTED_ONLY`. The legacy entry also dereferenced a missing run before validating its path. Path checks now run first. The rerun enables only local scripted work. First failures are retained.

最后接入时 TS18046 和 TS18048 分别要求检查消息数组与可缺的 Core 诊断，均已修复。`npm run check` 通过。上列离线回归 52 项中 43 通过，9 个另需 v3 S 专用运行或到期重试标志的测试跳过。另列的 H3S 产品回环实际执行。20 份本地封存全部经 `verifyFormal` 复验，18 份动作完成、2 份未完成。收尾时专属 PG 数据目录无运行 PID 文件。按 H5 `4a3ea9b242acb92f87037368bc1b7fd442dbf945` 的 `readCalls` 实读时点修订后三个 X01-A 封存共 170 个回执与 12 个观察键，另核引用、域和判定结构。这不是完整 H5 资格验收。

TS18046 and TS18048 required guards on the message array and optional Core diagnostics. Both were fixed and `npm run check` passed. The listed offline regression ran 52 tests, with 43 passing and nine legacy S runtime or due-retry tests skipped by their own flags. H3S product loopbacks ran separately. All 20 local seals passed `verifyFormal`, with 18 completed and two incomplete. No postmaster PID file remained under the dedicated PG roots. H5 `readCalls` at `4a3ea9b242acb92f87037368bc1b7fd442dbf945` read 170 receipts from the three cutoff-corrected X01-A seals. Additional host assertions checked 12 keys, references, domain and verdict structure. Full H5 qualification is pending.

**NOT_TESTED** · 真实上游身份、token 与费用、真实模型完整长链策略、真实回答质量、独立盲评、完整双臂 W/F/E、CI、线上部署。分页 v2 复测 W 与 X01，R03、R04 和 R08 未以 v2 重新跑产品。W3 v2 测试在最后的私题时点改动之前，W 没有计分项目；该改动后的产品复测范围为 X01。旧封存不作为新版真实预检。所有内容、原始日志、恢复状态与密钥位置均不入库。

**NOT_TESTED** · Live upstream identity, tokens and cost, long-trajectory model behavior, real answer quality, independent blind grading, full paired W/F/E, CI or deployment. Paging v2 product reruns covered W and X01. R03, R04 and R08 were not rerun on v2. The W3 v2 run preceded the final private cutoff correction. W has no scoring items. Product reruns after that correction covered X01. Older seals do not qualify the new live preflight. Source text, raw logs, recovery state and credential locations remain outside Git.

## W01 返修 · 进度与停域 / W01 repair · progress and shutdown

**首错 / First failure.** 现场由 W 执行者核验。基线 `a236e2b` 的 S 第 5 步在预留后 150.040 秒中断。动作内已有 7 次主调用和一次摘要完成，第二次摘要已收到 HTTP 200 与 28,111 字节，缺结束和用量。原 worker RPC 从动作开始固定等 150 秒，超时时中断整个进程组。清理继续向已退出的 worker 请求 stop，RPC 失败和物理存活共用 `S_STOP_UNCONFIRMED`。现场另核实了进程和专属 PG 已停。原动作及网络未决，保持不完整，禁止重发。本次仅收到脱敏现场证据，未接触现场树。

The W operator verified step five of the Secretary arm at `a236e2b`. The interruption came 150.040 seconds after reservation. Seven Main calls and one summary had completed. The next summary had HTTP 200 and 28,111 bytes without a terminal frame or usage. The worker RPC applied a fixed 150-second timer to the whole action and interrupted the process group. Cleanup then requested a stop from the exited worker. A failed RPC and a surviving process shared `S_STOP_UNCONFIRMED`. The operator separately confirmed process and dedicated PG shutdown. The uncertain step and wire stay incomplete and cannot be sent again. This repair used redacted evidence without accessing the live tree.

**实现 / Implementation.** 以 H2 `6158c26` 为基线。投递及已发起的维护操作按冻结的 `idleMs` 和单调时钟计无进展时长。H2 校验入站、预留出站、收到响应头和响应块、持久化回执时通知。安静期间通过只读 API 核同域、同实例、严格递增的游标。普通轮询、失败和重复游标不延长等待。上游独立失活检查继续生效。机会的截止、步数及时间上限仍限制开始新轮询，已启动的操作完整计时，超限按原审计规则处理。`secretary.wait` 记录计时、通知和游标计数。没有增加投递、维护机会或模型权限。

On H2 `6158c26`, delivery and started maintenance operations use frozen `idleMs` on a monotonic clock. H2 reports incoming request validation, outbound reservation, response headers and chunks, and persisted receipts. During quiet periods a read-only probe checks for a strictly increasing cursor on the same domain and instance. Polling alone, failed probes and unchanged cursors confer no time. The upstream idle guard remains independent. Deadline, steps and duration still bound new polls. Started work counts in full, with excess time subject to the existing audit. `secretary.wait` records timing, notifications and cursor counts. No extra deliveries, maintenance opportunities or model permissions were added.

**停域 / Shutdown.** 停机只运行一次。中断后禁发后续 RPC。分别记录正常响应、强制停止、独立进程组退出、工具桥关闭、专属 PG 身份核验与停库结果。只有物理停域确认后才释放域，任一项未核实则保持占用。未决或非正常停止不产生可恢复检查点。恢复还要复核 `secretary.termination` 对应启动代次、进程组与进程均已退出，以及原有域、数据库、账本与副作用一致性。H2 继续拒绝未决恢复。

Cleanup runs once. Interrupted workers receive no further RPCs. The receipt separates normal acknowledgement, forced termination, process-group exit, bridge closure, dedicated PG identity and PG shutdown. Release requires confirmed physical shutdown of every opened component. An uncertain action or abnormal exit cannot produce a recovery checkpoint. Resume also checks `secretary.termination` against the boot generation, verifies both worker and group absence, and retains the domain, database, ledger and effects checks. H2 continues to reject unresolved recovery.

**局部验证 / Scoped verification.** 本地独立 Core、独立 PG 与无凭据回环。首次长请求用每 22 秒一个字节模拟 154 秒单条 SSE。S 自身 `transport.ts` 的单次尝试上限为 120,000 毫秒，约 120.5 秒断开。H3S 计时未过期，已收到 6 字节，H2 首错 `FORMAL_NETWORK_UNCERTAIN`，状态 UNKNOWN。未修改 S，不重发。另一次沉默模拟发送首字节后停止，在 7 秒失活门限下记录 `FORMAL_WIRE_IDLE`，保留游标 1、未决动作和唯一 UNKNOWN 请求，域关闭，恢复被拒绝。两次均封存为不完整。

The local tests used isolated Core and PG with an unauthenticated loopback. The first long test attempted one 154-second SSE response, one byte every 22 seconds. S has a native 120,000 ms per-attempt limit in `transport.ts`. It disconnected around 120.5 seconds after six bytes. The H3S timer had not expired. H2 recorded `FORMAL_NETWORK_UNCERTAIN` and UNKNOWN. S stayed unchanged and there was no resend. A separate silent response stopped after one byte. A seven-second idle threshold produced `FORMAL_WIRE_IDLE`, cursor one, a pending action and one UNKNOWN request. Physical shutdown was confirmed and resume was refused. Both runs were sealed incomplete.

两组测试按顺序执行。最初在长流模拟仍持有宿主控制锁时并行启动调度回归，得到 `CONTROLLER_BUSY`。保留首错，未解锁或绕过隔离。

Run these suites sequentially. An initial concurrent schedule regression hit `CONTROLLER_BUSY` while the slow stream held the host lease. The first failure is preserved. No lock was removed or bypassed.

```sh
npm run check
env -i PATH="$PATH" H3S_WORKER_WAIT=1 BENCHMARK_DISABLE_JUDGE=1 node --import tsx --test --test-name-pattern 'Secretary worker' test_case/offline/benchmark/measurement-formal-secretary.test.ts
env -i PATH="$PATH" BENCHMARK_DISABLE_JUDGE=1 V3_PRIVATE_PACK="$G" node --import tsx --test --test-concurrency=1 test_case/offline/benchmark/measurement-{formal-secretary-wait,formal-schedule,formal-window,v3-m,v3-s}.test.ts
```

改用单动作两次模型调用，中间一次只读 `sandbox_mail.list`，每次四段间隔各 19.5 秒。首次跨工具模拟动作持续 157.674 秒，计入 18 次 H2 通知与 2 次游标前移，正常暂停并恢复。恢复时原生对齐到期，模拟端点为禁用推理的对齐请求错误附带推理，H2 拒绝 `FORMAL_UNEXPECTED_REASONING`。原域未决封存。新域复测按已有 W3 脚本省去对齐推理，保留自然维护调用，逐条核对回执。

The revised action used two model calls around one read-only `sandbox_mail.list`, with four 19.5-second gaps per call. The first tool test ran for 157.674 seconds with 18 H2 notifications and two cursor advances. Pause and resume succeeded. Native alignment became due on resume. The fixture wrongly included reasoning on a disabled-thinking request. H2 rejected it with `FORMAL_UNEXPECTED_REASONING`. The unresolved domain was sealed. The new fixture follows the W3 script by omitting alignment reasoning and checks every receipt including naturally occurring maintenance.

**结果 / Results.** 复测通过。首动作耗时 157.636 秒，18 次通知与 2 次游标前移，冻结失活门限为 30 秒。游标 2 正常停机，同域恢复至 3 再正常停机，6 个回执均完成，包括 3 次 Main 与各一次摘要、提取、对齐。按测试设计仅验证 W3 前缀。类型检查通过，串行回归 46 项中 37 项通过，9 项历史运行开关未启，含本次新增 6 项纯测试全通过。另行执行的两个产品回环用例均通过。下表四份不完整封存均通过 `verifyFormal`，无残余域占用，专属 PG 无 PID 文件。真实上游修复复测、完整双臂 W、F/E、CI 为 **NOT_TESTED**。

The rerun passed. The first delivery took 157.636 seconds with 18 notifications, two cursor advances and a 30-second idle threshold. It stopped cleanly at cursor two, resumed in the same domain and stopped cleanly at three. Six receipts completed, covering three Main calls, one summary, one extraction and one alignment. This test intentionally covers a W3 prefix. Type checking passed. Serial regression passed 37 of 46 including all six new unit tests. Nine legacy runtime flags were off. Both separately exercised product loopback cases passed. All four incomplete seals below passed `verifyFormal`, with zero remaining owners and no dedicated PG PID file. A live rerun of the fix, full paired W, F/E and CI remain **NOT_TESTED**.

| 回环 / Loopback | 封存摘要 / Seal SHA-256 |
| --- | --- |
| 单次尝试上限 / Native attempt limit | `f01e01fa53d633939d2a1f989efc8657b1887f10e7569e04b21bd5c91911e26d` |
| 失活 / Idle | `a3af8b652a6112962423feb159373043c5671a3b22873d9ce90d2a5c7189dbb0` |
| 首次跨工具 / First tool test | `5f8b8fe36eb01bf0956f1cf38708d2d1a03a10b1c4653957a41ebf166ec957a4` |
| 正常停续 / Clean stop and resume | `425070b7d8332087be4193f38fdc52fafebfd4d8e3547f32002f2435d0ee2798` |
