# P8 · I8 集成 / Integration

[方案](../../fix_20261215_issue8_formal.md) · [Plan](../../fix_20261215_issue8_formal.en.md) · [手册](../../../formal.md) · [Guide](../../../formal.en.md) · [B8a](P8-B8a.md) · [B8b](P8-B8b.md)

2026-12-15 HKT · #8 × Core #125 · `codex/issue8-p8-isolation` → `main` · `FIXTURE_ONLY`

## 交接与退出条件 / Handoff and stop conditions

- B8b 交付头 `b0cd401be16e572da736f289a647c72f5c33048d`。已查 `78286ea..b0cd401` 只有四个文档文件。末次增量源码复核为 PASS_PENDING_CI。复核后确认 `absentBaseline`、`emptyPoint` 在采集和重建中只用于初值和比对，未发现修改。Pi 工具回执测试在动态导入前核对两层 gitlink、规范远端、锁与干净状态。
- W01–07 永久封停。严格入口与诊断父批、子批均用摘要拒绝复用，W07 的随机标识只保留 SHA-256。旧版只读入口的历史例外不增加。按原冻结读者验证既有封存。拒绝旧来源、版本、缺证、未决和未停妥的域。未取得有效 PAUSED 及完整前缀不得恢复。
- 只在新的非部署域使用本机脚本端点，无服务商凭据，禁用裁判。真实时钟和原判据不变。任何意外停在本轮隔离域并保存首错及清理结果。若误放、漂移或重复派发，撤销候选，代码与锁成对恢复至此前已验版本。保留原件，不回退数据、不重派。无自动后继。

The B8b handoff above differs from `78286ea` only in four documents. The final incremental source review returned PASS_PENDING_CI. Inspection found no mutation of the frozen initial baseline or watermark in collection or replay. The Pi receipt test verifies both levels of gitlinks, canonical origins, locks and clean trees before importing the tool.

W01–07 remain permanently closed. Strict starts, resumes and diagnostic parent and child checks reject retired names by digest. Only the SHA-256 of the random W07 name is stored. Existing read-only exceptions remain unchanged. Use original frozen readers for historical seals. Reject stale sources, old versions, missing proof, unresolved work and unverified shutdown. Resume requires a valid PAUSED state and a complete verified prefix.

Use only new non-deployment domains and local scripted endpoints, with no provider credentials and grading disabled. Preserve real clocks and the original gates. Stop unexpected failures in their own domains. Keep first errors and cleanup outcomes. On false admission, drift or duplicate dispatch, withdraw the candidate and restore the previous verified code and locks together. Keep all original evidence. No data rollback, redispatch or automatic successor.

## 执行锁 / Execution pins

S 分支 `codex/benchmark8-p8-operations`。只从同轮本机干净检出取回 S 对象，保持规范远端。发布前仍需从规范远端验证全新递归检出。v2 保留 `873b66f4b906ff53a62476ff5dd1466649c427f7`，两份 Pi 保留 `16787ad5b2dc748047f314ca1bfe7708f30f54f3`。候选只含 128000。Core 模拟 cold 同域重启，峰值 94726、余量 26874、下界 99712。七档依次为 Main 8192、Task 4096、摘要 8192 与 16384、提取 4096、对齐 4096 与 8192，均关闭思考。

S uses the branch above. The S object came from the clean local checkout for this round. Canonical origins are unchanged. Fresh recursive retrieval from canonical remotes remains a publication check. The v2 and Pi pins are unchanged. Only 128000 is a candidate. The simulated Core cold restarted in the same domain with a 94726 peak, 26874 spare and 99712 lower bound. The seven tiers use 8192 for Main, 4096 for Task, 8192 and 16384 for summary, 4096 for extraction, and 4096 and 8192 for alignment. Reasoning is off throughout.

| 项目 / Item | SHA |
| --- | --- |
| S | `0cf1b6f703485298998689cb74fd36e6f7c4058a` |
| matrix · raw | `010acbf304c3b196e4a7724a17d6ff2633eae2e0365e798bbec19e6b4719deba` |
| configuration | `f919e231360ed1b2ebc0824992dffa671f7f6d8772039e42be6d2f5d56192a10` |
| `s125-p8-cold` closed | `a93ea41edc8097fe927299a27e6301ef24d30ff919ce558e963974402549b5f1` |
| report · `JSON.stringify` | `e646e45dae2f5ce4bf2abd2dd46856aaceccb51cb8108ecdc4a3e2617ad90d7f` |
| report · CLI raw with LF | `b06d5bb4f471182eb2d9b14de7d5f75b8d10107afeee4a065d0353455ed6db80` |

以上为模拟证据。新域回环、离线回归、历史对照与最终独立复核另验。此处不签发选窗、liveCold 或正式资格。

These pins are simulated evidence. New-domain loopback, offline regression, historical replay and independent final review are verified separately. No selection, liveCold or formal qualification is issued here.

## I8-T · 首次回环与纠偏 / First loopback and correction

B `74dd4e6fb7644363d8bca6b7ec93d7962594e44e` 的锁与退役增量复核 PASS_PENDING_CI。首次无注入 CLI 回环在请求暂停后，前缀核验报 `FORMAL_SECRETARY_PROOF`，以 FAILED 封存，摘要 `fc1bfecf0bfaa30fd589b38b3ce98a966431af65f3f3edd87b146ef060c8494d`。未获 PAUSED，不恢复。已停 PG、端点和进程组，Lima 无活动资源。四次真实包装进程分别在就绪前退出 1，启动门均关闭、未尝试传入命令、独立组探针均为 DETACHED_ESRCH。上述证据不证明 shell 能执行。

双禁只读复查 186 笔原生交易。五笔操作均在同处报 ACTION_INVALID。夹具误设 ModelCall.request.tools，实际请求只有 messages。锁定 Pi 与七次 Task、每次六项工具声明逐字节对照全部相符，脱敏回执 `9a9b6c9436074d01129c277a567c1c094d748ddc56ec0639316e44bb6980f281`。首轮增量方案复核 CHANGES_REQUIRED。修订并复核工具重放顺序、同名覆盖、数组 CAS、供应方映射、顶层替代及多调用，R2 PASS_PENDING_CI。保留锁、权限、证据版本和实时时钟。执行头、来源及工具重冻，另开新域，不更改首次判定。

The lock and retirement delta at the B head above received PASS_PENDING_CI. The first CLI loopback used an unmodified local script route. Pause verification failed with the error and seal above. No PAUSED state or resume. PG, endpoint and groups stopped, with no active Lima workload. Four independent wrapper exits had code 1 before readiness, each with a closed gate, no attempted command transfer and DETACHED_ESRCH. This does not demonstrate shell execution.

A double-disabled read-only scan of 186 native transactions traced all five ACTION_INVALID results to the same access. A synthetic fixture had invented a top-level tools field absent from the saved request. The verified Pi source reproduced all 42 declarations byte for byte. The initial correction plan received CHANGES_REQUIRED. R2 received PASS_PENDING_CI after specifying ordered replacement and deletion, canonical CAS array bytes, strict provider projection, rejection of top-level alternatives and checks on every call.

离线读者在封存消息上复现 Pi `transcript.ts` 的 Map 规则。先删后加，同名覆盖不移位。按 Core `context.ts` 对齐消息、角色、工具调用标识和 tools_schema 字节。仅接受实测的有序 function 映射，strict 为 false，保留参数原样，逐项核对线上的名称和参数。每个调用都要求唯一对应。仅测试对照导入锁定 Pi。

The offline reader reproduces the pinned Map semantics over the saved messages, deleting before adding and replacing existing names in place. Match Core message bytes, role mapping, tool call ID and the compact tools_schema array. Require the observed ordered function mapping with strict false and unmodified parameters. Compare each wire name and parameter object. Every call must resolve uniquely. Only tests import pinned Pi. Authority, evidence version and real clocks are unchanged. Refreeze the execution head, sources and tooling in new domains. The original verdict stands.

首轮类型检查发现变异辅助函数直接使用 unknown，补数组断言。复查 `npm run check` 通过，双禁 native-action 与 native-store 串行 179/179。修订读者只读诊断原失败封存，原生总项及五笔分项均无差异。仅作定位，未用于准入。

Initial type checking caught an unnarrowed unknown in the mutation helper. An explicit array assertion fixed it. Type checking passed and the two focused double-disabled suites passed 179/179 in sequence. Read-only diagnosis of the failed seal with the corrected reader found no remaining global or per-operation mismatch. This comparison grants no admission.
