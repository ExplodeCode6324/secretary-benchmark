# P7 · B7 宿主与回归 / Host and regressions

[方案](../../fix_20261214_issue8_formal.md) · [Plan](../../fix_20261214_issue8_formal.en.md) · [运行手册](../../../formal.md) · [Runbook](../../../formal.en.md) · [隔离 / Isolation](P7-isolation.md) · [故障注入 / Faults](P7-fault.md)

2026-12-15 HKT · #8 · `codex/issue8-p7-diagnostic` → `main` · Node 22.22.0 · `npm ci --ignore-scripts`

## 实现与回审 / Implementation and re-review

原 Core 锁不动。独立版本和用途、唯一后继与先占槽位见 `7aa2659`。双构建、封停对账见 `696206b`、`a57cdba`。W、接管、E1/E2、裁判与重建见 `c7756cd`、`5138fb7`。脚本回环和实发同走命令处理器，各自验证路由。正式凭证不能由诊断生成。原版缺 cap 的排除条件收紧到本臂仅一次原始拒绝、无任一输出上限、全臂零预留和零发送、封存和停域可核。必须预冻两版，再开独立新域。见 `f0154c9` 和 `c1785ba` 的混合头及悬空预约回归。

The previous Core lock stays pinned. The commits above separate purpose and version, reserve slots before work, register one successor, bind both ProkBot builds, reconcile stopped domains and implement the W, transfer, E1/E2, H5 and export paths. Loopback and live use the same command handler with separate route checks. Diagnostics cannot issue formal credentials. The stock exclusion now requires a single original refusal with no output cap, zero reservations and sends for the entire arm and verifiable shutdown and seal. Switching requires both builds frozen beforehand and a fresh domain.

本机独立复核 `c1785ba4c08d77958679381438e3bb0d0bac19c4` 所给差异，结论 **CHANGES_REQUIRED**，原文 SHA-256 `e9c17e799a1290d529dd71e2231a3705346f853324174b0d55c2669dc1e90bf1`。B1 属实。接管后父前缀误当作子目录活动槽，导致停止请求可能失败。`72ffec2` 改为从父目录读取已封前缀、核对原摘要，只操作子批活动槽。用两臂 H2 日程独测父封停及子活动，错摘要拒绝且无 stop 标记，正确请求后子槽 PAUSED，父目录清单及封存不变。该测试覆盖 status/stop 逻辑，不代替真实 E 接管。另三项意见均采纳。严格 E1 恢复原手动停续，诊断 E1 才自动停续。删除裁判悬空分支，丢失冻结即停。已 SELECTED 的 W 必须给出与原决定绑定的独立 R-Core 缺口表才可消耗唯一后继。准确头回审与 CI 待调度。

The independent local diff review at the commit above found B1. Transferred parent seals could appear active in the child directory and prevent stop. The fix reads and verifies the parent prefix in place. A two-arm H2 schedule exercises status and stop. A bad prefix digest leaves no stop marker. A valid request pauses the active child with the parent inventory and seal unchanged. Full live transfer remains untested. All three observations were addressed. Strict E1 retains its manual stop, diagnostic E1 self-stops, a missing judge freeze blocks recovery and a selected W needs an explicit pinned R-Core gap before committing its only successor. Exact-head re-review and CI are pending.

## 开发树验证 / Development-tree checks

- `npm run check` 通过。初次诊断版本字面量、过渡接口和 selectionHash 类型收窄失败已修正。首次定向组合 90 项中 88 过、1 跳过、1 失败。旧版故障夹具先报 FORMAL_RETIRED_CAMPAIGN，调整为先识别失败域 FORMAL_W_QUARANTINED，仍拒绝恢复。增加缺口表测试后 **91 项，90 过、0 失败、1 跳过**，64.37 秒。未给 `ISSUE8_W02_ROOT`，跳过历史 W02 实发原件读取。
- Type check passed after fixing literal, interim interface and selectionHash narrowing errors. The first focused run had 88 passes, one skip and one failure. The older failed fixture now reports quarantine before version retirement. Both paths prohibit resumption. With the gap assessment regression the rerun had **90 passes, zero failures and one skip out of 91**, in 64.37 seconds. W02 original live evidence requires the separate root named above.
- 混合套件前三次依次缺 work-version.json、FORMAL_HOST_SCHEDULE、FORMAL_PRIVATE_KEYS。修正脚本 S cap 为 8192、隔离并行源码变动对脚本夹具的影响、分开先失败和保留回答的测试槽，保留生产校验。第四次 **1/1，883.67 秒**。严格 W 因 S 失败封停，新域仅派未发 P。E1 实际 H2 stop、PAUSED 和 resume，12 臂次、56 键。E2 216 臂次、798 键加 12 跨项。两批各 36 个独立控制、42 项全过。保留两个回答，包含答后臂失败，原评一次格式错误，按允许范围复评后均为 FAIL。两批双禁导出重建一致，改字节和混用正式入口均拒绝。测试启动早于 `f0154c9` 及 B1 修订，I7 须重跑。
- The first three mixed attempts lacked work-version.json, detected schedule drift, then blocked missing keys. Fixes corrected the scripted Secretary cap, insulated test doubles from concurrent edits and separated failure and answer slots. The fourth run passed in **883.67 seconds**. A strict S stop led only to the untouched P in a new domain. E1 used an actual H2 pause and resume over 12 runs and 56 keys. E2 covered 216 runs and 798 keys plus 12 cross checks. Both calibrations passed 42 items in 36 controls each. Two answers survived, including one followed by arm failure. One malformed grading reply received an eligible review. Both answers remained FAIL. Both exports rebuilt identically with both lanes disabled. Tamper and use of the strict reader failed. The run started before `f0154c9` and B1. Repeat at I7.

## I7 复验入口 / I7 replay

纳入隔离修订 `55bab0e` 后再次类型检查通过，下列定向复验 12/12，无跳过。对应宿主、隔离、手册及计划的本地文件链接已核。After integrating the isolation revision, the type check and 12 focused cases passed with no skips. Local links in the receipts, plans and runbooks resolve.

```sh
env -i PATH="$PATH" HOME=/var/empty LANG=en_US.UTF-8 V3_PRIVATE_PACK="$PWD/.local/benchmark/issue8-materials/G" \
  node --import tsx --test --test-concurrency=1 \
  --test-name-pattern="transferred status|^P7 |^W never retries|^a selected W|^W01 double-disabled" \
  test_case/offline/benchmark/measurement-formal-{diagnostic-policy,h6,isolation,schedule}.test.ts
```

先核干净集成头、准确 S、两个 gitlink 和递归依赖、同头 cold 与 H1 的 74 个文件。仅在隔离非部署检出根目录，私有路径 0700、文件 0600，独占 `.local/benchmark/{formal-host-v1,formal-v1,exports}`，不同树串行。禁止并行编辑、共享凭据或并行跑原生控制器。命令用 zsh 或 bash。

Check the clean integrated head, S, both gitlinks and recursive dependencies, same-build cold and 74-file H1 pack. Run serially at the root of a non-deployment checkout, with exclusive access to the three directories above, private modes 0700/0600 and no credentials, concurrent edits or native controller. Use zsh or bash.

```sh
umask 077
npm run check
pack="$PWD/.local/benchmark/issue8-materials/G"
env -i PATH="$PATH" HOME=/var/empty LANG=en_US.UTF-8 V3_PRIVATE_PACK="$pack" \
  node --import tsx --test --test-concurrency=1 \
  test_case/offline/benchmark/measurement-formal-{schedule,capacity,diagnostic-policy,diagnostic-fault,h2,h6,h6-private,isolation,ledger,materials,p4,window}.test.ts
env -i PATH="$PATH" HOME=/var/empty LANG=en_US.UTF-8 V3_PRIVATE_PACK="$pack" H6_FULL_PRIVATE=1 \
  node --import tsx --test --test-concurrency=1 \
  test_case/offline/benchmark/measurement-formal-diagnostic-private.test.ts
```

混合测试通过 `formalCommand`，测试进程替换产品适配器、构建检查、原生隔离和 wire 审计。仅本机脚本端点，未达题使用测试 H2 夹具。单独 CLI 子进程只测争用负例。测试无产品放行开关。I7 另验原生 CLI、真实 stage.current、两版镜像与权限、独立域切换、精确版本、300 秒重试、隔离、W06 原件与 953 项清单。真实模型效果、正式评分、部署、发布和账务 **NOT_TESTED**。

The mixed test invokes the production command handler. Only its test process substitutes product adapters, build checks, native isolation and wire audit. It uses loopback and authors H2 fixtures for unreached items. A separate CLI process covers contention only. No production bypass exists. I7 must separately check native CLI and stage.current, both images and permissions, fresh-domain switching, exact versions, the 300-second retry, isolation, original W06 seals and the 953-entry inventory. Live provider outcomes, formal scoring, deployment, publication and billing remain **NOT_TESTED**.
