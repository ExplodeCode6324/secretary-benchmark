# #7 · [PR #12](https://github.com/ExplodeCode6324/secretary-benchmark/pull/12) · CI

[计划 / Plan](../../fix_20261213_issue7_measurement.md) · [F](F.md) · [回归 / Regression](../../../../test_case/offline/benchmark/differential.test.ts)

## 2026-12-13 · Ubuntu · 67ce8a8

首轮 Ubuntu 在合并预览 `cf2cd03` 的第 210 项 `v2 worker imports and mounts the historical pin only` 报 `V3_DIRTY_MODULE`。798 项中通过 759、失败 1、跳过 38。栈指向旧 Secretary 根目录。独立干净副本按 CI 顺序运行第 37、38、210 项，前两项通过，第三项同栈失败。旧版评分工具从自身模块位置推导可写目录，两项差分测试直接加载旧 SUT，留下 29 个评估文件、2 个复核文件及 13 个公开问答夹具文件。普通 status 为 0，含忽略文件为 44。

差分测试改用独占的临时本地克隆，按双锁检出旧 Secretary 与嵌套 pi，结束删除该克隆。旧版与当前版的请求、控制、报告、重放和封包断言均保留。新增用例在两项运行后重验双锁。生产校验、忽略规则与 CI 选择保持原样。首次试修遗漏 pi 导致两项 `ERR_MODULE_NOT_FOUND`，补齐后 15 项通过但类型检查报 TS2769，改从强类型双锁结果取提交号。

## 2026-12-13 · English

The first Ubuntu run at merge preview `cf2cd03` failed test 210 with `V3_DIRTY_MODULE` at the historical Secretary root. Of 798 tests, 759 passed, one failed and 38 were skipped. A clean local clone reproduced the same stack after tests 37 and 38 passed in CI order. The old grading harness derives writable directories from its own module location. Running differential tests in the SUT left 29 assessment files, two review files and 13 public QA fixture files. Ordinary Git status showed zero, while the ignored-file check found 44.

The tests now use a disposable local clone of both locked historical commits, including nested pi. All original request, control, report, replay and packet comparisons remain. A new regression rechecks both source locks after the differential tests. Production verification, ignore rules and CI selection are unchanged. The first fix omitted pi, causing two `ERR_MODULE_NOT_FOUND` failures. Adding pi passed 15 tests but exposed TS2769. Using the typed dual-pin result resolved it.

## 本地定向复测 / Local targeted retest

```sh
npm run check
node --import tsx --test --test-concurrency=1 test_case/offline/benchmark/{differential,measurement-v3-f,standalone}.test.ts
git submodule foreach --recursive 'git status --porcelain --ignored --untracked-files=all --ignore-submodules=all'
```

macOS · Node 22.22.0 · 类型检查通过，15/15 通过，0 跳过。四个子模块目录均无改动或忽略文件，临时差分克隆残留为 0。托管复跑单列。

macOS · Node 22.22.0 · Type check passed. All 15 passed with no skips. All four module checkouts remained clean including ignored files. No temporary differential clone remained. Hosted reruns are separate.
