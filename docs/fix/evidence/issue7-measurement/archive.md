# #7 私有证据归档 / Private evidence archive

[计划](../../fix_20261213_issue7_measurement.md) · [Plan](../../fix_20261213_issue7_measurement.en.md) · [联调 / Integration](integration.md) · [历史复算 / Historical replay](H.md)

2026-12-13 · `VERIFIED_PRIVATE_ARCHIVE`

| 工件 / Artifact | 字节 / Bytes | SHA-256 |
| --- | ---: | --- |
| `issue7-evidence.tar.gz` | 278,202,060 | `8ab98faf630024f1ab53456dd3cf8dd4aeb2ebdb4aeed94240e05ed50646366d` |
| `MANIFEST.json` | 7,877,678 | `809d1b42479511003b82b35e1ec7df27e5707e3717f8c4eba5037501c8773e97` |

核对 I 的设施停机和证据归属后，将 F、H、L、G、R、M、S、N 与 I 的允许证据打包到已挂载的指定私有 NAS。归档包含 21,493 个常规文件，成员字节合计 1,271,978,843。五份 I 源运行包含 `9c3f6652` 的首轮 `V3_CLEAN_CHECKOUT_REQUIRED` 中断和单独 STOPPED/resume 链。历史原评、复评、脚本评分控制和首次失败均可沿私有清单定位。凭据、PG、目标数据域、运行物与独立管理资源均排除。H 的历史原包和 L 的八个上游及 smoke 原件沿用旧 NAS 封存，核对原包与原清单摘要后记录恢复定位。

Verified I's shutdown and evidence ownership before archiving the allowed F, H, L, G, R, M, S, N and I evidence to the configured private NAS. The archive contains 21,493 regular files totalling 1,271,978,843 member bytes. The five I source runs include the first `V3_CLEAN_CHECKOUT_REQUIRED` interruption in `9c3f6652` and the separate STOPPED/resume chain. The private manifest locates original grading, adjudications, scripted scoring controls and initial failures. Credentials, PG, target data domains, runtime artifacts and separately managed resources were excluded. The original H source and eight L upstream and smoke files remain in previous NAS archives. Both original archive and inventory digests were verified and recorded with recovery references.

本地 tar.gz 和 NAS 副本分别通过 gzip、成员路径、种类、权限、长度和 SHA-256 校验。以 NAS 副本在非部署检出的独立私有目录恢复，23 份包级封存复核通过。由 `18df0cf` 在目标与裁判禁用时执行四次 `measure-v3 report`，逐字节复算对应在线报告，并核对 I 的固定摘要。[联调回执](integration.md)

Verified gzip integrity, member paths, types, modes, lengths and SHA-256 for the local tar.gz and the NAS copy. Restored from the NAS copy in an isolated private directory of the non-deployment checkout. All 23 package-level seals verified. Using `18df0cf` with target and judge disabled, all four `measure-v3 report` runs regenerated the online report bytes and matched the pinned digests. [Integration receipts](integration.md)

| 恢复样本 / Restored run | 实跑提交 / Execution commit | 退出 / Exit | 复算状态 / Replay status |
| --- | --- | ---: | --- |
| 恢复演练 / Stop and resume | `811d34b` | 0 | COMPLETE |
| 三臂预检 / Three-arm preflight | `811d34b` | 1 | INCOMPLETE |
| Secretary native dev | `18df0cf` | 0 | COMPLETE |
| Secretary 100k | `18df0cf` | 1 | INCOMPLETE |

从原 NAS 源及本轮还原的十份 D2 回执重算 H，全量 JSON 与已归档的 I 历史输出逐字节一致，摘要 `70d4de84e507805c456e45c47acb165efb50c04af487ead3eb7892885d79e531`。归档验证覆盖证据恢复和离线重算。恢复原运行数据域和服务、真实模型、正式题库评分、smoke 与长程校准均为 NOT_TESTED。私有恢复说明、完整清单和回执已读回，源文件保留。

Recomputed H from the original NAS source and ten restored D2 receipts. The full JSON was byte-identical to the archived I history output, with the summary digest above. The archive check covers evidence recovery and offline recomputation. Restoration of original runtime domains or services, live models, formal scoring, smoke and sustained calibration remain NOT_TESTED. The private recovery guide, full manifest and receipt were read back. Source files were retained.
