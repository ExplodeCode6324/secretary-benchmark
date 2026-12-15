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
