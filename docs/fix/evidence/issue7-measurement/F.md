# #7 F · 来源与冻结契约 / Sources and frozen contracts

[计划](../../fix_20261213_issue7_measurement.md) · [Plan](../../fix_20261213_issue7_measurement.en.md) · [Tests](../../../../test_case/offline/benchmark/measurement-v3-f.test.ts)

2026-12-13 · `aff63d63a72eb4b952df0d687c427703e98a73b6` · Node 22.22.0 · npm 10.9.4

## 范围

- `sut/secretary@873b66f4`、旧锁、旧 worker 及旧命令不变。用本地 Git 对象初始化，登记公开 origin 并核对两套递归子模块。新增 `sut/secretary-v3@ecea5c2d`，两版 pi 同为 `16787ad5`。v3 锁 SHA-256 为 `c07170c524ccc64910f46ebb23721faccf3c3e25610cb3b0f704c95f8167b758`。根包锁 SHA-256 为 `de74c8a2119f2ca93d35bcab1ab5b243b0d80b5e711ad1de2f68e0753f02d0e9`。仅新增 js-tiktoken 1.0.21、parse5 7.3.0 和间接依赖 entities 6.0.1。
- `measurement/v3/source.ts` 的 `verifySources()` 核对锁、URL、gitlink、工作树、依赖锁与已装直接依赖版本。派发和恢复从干净候选取 `sourceFingerprint().sha256`。离线重算读取封存身份。`config.ts` 的 `freezePlan` 按 run、arm、sample、repeat 冻结一次，`verifyPlan` 传入重新核验的来源、输入、运行时、适配与评分摘要。语义时刻和阶段截止使用 UTC 毫秒。只向目标投递 `assertDelivery` 放行的内容。通过 `contract.ts` 的各 assert 函数核对证据、观察、检查点、判定与冻结身份。缺值带原因和说明。
- 预算按角色显式声明，秘书的工具和安全预留为公共设置。Main 预留 World 上界 6144，实际请求按产品已呈现量抵扣。独立进程验证五角色 32768/28672/4096、摘要 2048 和重试 4096。`windowMatrix` 只接已核验的适配回读，缺臂保留 UNKNOWN。三臂三窗仅验证配置合法性。跨臂共窗、实际请求/工具、系统重启、真实模型与能力成绩均为 NOT_TESTED，由对应后续工作另验。

## Scope

- Preserved the historical 873b66f4 checkout, lock, worker and command. Initialized both submodules from local Git objects with public origins and verified recursive pins. Added ecea5c2d with the same 16787ad5 pi pin. Lock digests are listed above. Only js-tiktoken 1.0.21, parse5 7.3.0 and transitive entities 6.0.1 were added.
- `verifySources()` checks locks, URLs, gitlinks, clean module trees and installed direct dependency versions. At dispatch and resume use `sourceFingerprint().sha256` from a clean candidate. Offline replay uses sealed identity. Call `freezePlan` per run, arm, sample and repeat, then `verifyPlan` with fresh source, input, runtime, adapter and scorer hashes. Use UTC milliseconds for semantic time and phase cutoffs. Only validated Delivery content crosses the target boundary. Check evidence, observations, checkpoints and verdicts against the freeze. Missing values carry an explicit reason and detail.
- Role settings are explicit. Secretary uses shared safety and tool reserves. Main reserves up to 6144 for World, with rendered content offset by Core. A separate Core process verified all five roles at 32768/28672/4096 and summary attempts at 2048 and 4096. Supply only verified adapter checks to `windowMatrix`. Missing arms remain UNKNOWN. Static configuration covered three arms and three windows. Actual common capacity, final requests/tools, system restart, live models and capability scores remain NOT_TESTED in F.

## 本地验证 / Local checks

```sh
git submodule update --init --recursive
npm ci --prefer-offline --no-audit
npm run check
node --import tsx --test --test-concurrency=1 test_case/offline/benchmark/{measurement-v3-f,standalone}.test.ts
git diff --cached --check
```

本包 7/7，旧回归 5/5。无非预期失败。初始化时 Git 提示嵌套仓库，已用 `git submodule absorbgitdirs` 规范化并复验。安装有 node-domexception 弃用警告。临时负例目录仅在自身范围内清理。未更改产品或启动部署实例。

F passed 7/7 and existing checks passed 5/5. No unexpected failure. Normalized the embedded repository warning with `git submodule absorbgitdirs` and rechecked both trees. npm warned about deprecated node-domexception. Removed only the temporary negative-test checkout. No product changes or deployment startup.
