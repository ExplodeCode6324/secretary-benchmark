# #8 P6 · 依赖清单检查 / Dependency inventory check

2026-12-15 HKT · [计划](../../fix_20261214_issue8_formal.md) · [Plan](../../fix_20261214_issue8_formal.en.md) · [PR #15](https://github.com/ExplodeCode6324/secretary-benchmark/pull/15) → `main` · `78cf64d5ff429d75dd8a2582be79c3a7ccc4f5e8`

## 首错与范围 / First failure and scope

[Ubuntu CI](https://github.com/ExplodeCode6324/secretary-benchmark/actions/runs/49382899663/job/151986054082) · Node 22.23.5 · 901 PASS / 2 FAIL / 65 SKIP · `test_case/offline/benchmark/measurement-formal-inventory.test.ts` L17, L123 · `FORMAL_INVENTORY_ERROR`

在独立工作树固定 Node 22.23.5、npm 10.9.9、macOS arm64 和离线缓存，对照两种安装方式。直接运行原 worker，保留空环境和固定参数。普通安装触发 esbuild 0.28.2 的 `maybeOptimizePackage`，用硬链接替换启动脚本。清单拒绝多链接文件，线程提前退出，第二项失败时还没机会模拟缺失消息。CI 日志只给出包装错误，以下是本机复现。

In an independent worktree on macOS arm64, both installs used Node 22.23.5, npm 10.9.9 and the offline cache. A direct worker probe kept its empty environment and fixed arguments. The default install ran esbuild 0.28.2’s `maybeOptimizePackage`, replacing the launcher with a hard link. Inventory rejected the shared file before the missing-message test could suppress a response. CI reported the wrapper error only. The observations below are local.

| 对照 / Control | 结果 / Result |
| --- | --- |
| `npm ci` | 3 PASS / 2 FAIL. 仅以下两项共享 inode / Only this pair shared an inode (`nlink=2`) · `esbuild/bin/esbuild` + `@esbuild/darwin-arm64/bin/esbuild`. Serial + worker · `UNSAFE_TREE_ENTRY` |
| 仅将启动文件换为独立副本 / Replace only the launcher with a separate copy | Serial + worker · 16079 entries each, worker exit 0 |
| `npm ci --ignore-scripts` | `nlink=1` for both. Serial + worker · 16079 entries each. `node --import tsx --test` and `tsx --test --test-concurrency=1` on the same file · 5/5 each |
| 分别注入硬链接和符号链接 / Inject a hard link and a symlink separately | Serial + worker · `UNSAFE_TREE_ENTRY` and `SYMLINK_TREE`. 移除后复验 / After removal · 16079 entries each, worker exit 0 |
| `npm run check` | 初次未初始化 SUT，TS2307 / TS7006。按 gitlink 从本机对象独立检出两个 SUT 与两份 Pi 后通过。 / First attempt lacked SUTs, TS2307 / TS7006. Passed after independent local checkouts of both SUTs and their nested Pi pins. |

仅对运行 `npm run verify` 的 Ubuntu 与 macOS 矩阵和对应复现说明采用[正式安装方式](../../../formal.md)。保留 continuation 安装、锁文件、链接拒绝、线程守卫和所有断言。本轮本地未跑全量 verify、宿主联调或真实模型。修复版远端 CI 待验。

The Ubuntu and macOS verification matrix and its reproduction guides now use the [formal install](../../../formal.en.md). Continuation setup, lockfiles, link rejection, worker guards and assertions remain unchanged. Full local verification, host rehearsal and live models were outside this check. Remote CI on the fix is pending.
