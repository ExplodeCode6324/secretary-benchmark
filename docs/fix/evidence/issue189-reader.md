# Core #189 X · 角色预算读取 / Role-budget reader

[索引 / Index](../README.md) · [中文操作](../../measurement.md) · [English guide](../../measurement.en.md) · [Core #189](https://github.com/ExplodeCode6324/Secretary/issues/189) · [测试 / Tests](../../../test_case/offline/benchmark/measurement-v3-generation.test.ts)

2026-12-14 HKT · `codex/issue189-reader` → `main` · Node 22.22.0 · npm 10.9.4

| 版本 / Revision | SHA |
| --- | --- |
| [#7](https://github.com/ExplodeCode6324/secretary-benchmark/issues/7) 基线 / Base | `8e2acce86a8a8f69f33aa685336dab30d91c3a92` |
| X 初版（已替换） / Superseded X | `0877aa6e53105bd0c548e671d523fe49c623c922` |
| 单轨代码与现行文档 / Single-policy change | `03b1db26815c5ba5aea878db1d0b593b1d458e02` |
| I-X 请求分段修复 / I-X request segment fix | `e5c91d9a4440785828e56a6c87d78e2093326fca` |
| Core K1 | `601838551a4d51150efca1970fb73515666bdbeb` |
| K1 本地四处换版 / Local K1 pin | `97f7fa9ccf58981a6ef9282263c15fab7dc8d495` |
| 模拟用量修复 / Scripted usage fix | `d4c909ab8fb887badfbe2d0a8867474a8baa2a02` |
| Core K2 | `ec24400a5b174a86322038fa36574f47fb9fa2eb` |
| K2 本地四处换版 / Local K2 pin | `d6dd004984d8c33e63366e64ef9955730123ec2e` |
| 整合 #13 / Integration with #13 | `8b6313e7eb96275926f2ae4dedc5ce4c442dec7f` |
| 原受测 Core / Original measurement v3 target | `ecea5c2df5606db218452c4815b251ae09a31b8a` |
| [#13](https://github.com/ExplodeCode6324/secretary-benchmark/pull/13) 只读归档 / Read-only archive | `0680062cf065aa0694ef313f9d6ff07f402ac8ab` |

**现状 / Status.** 已按 Master 的决定只读新配置。X 已整合 #13，固定 K2，通过递归取回、默认 F 等 21/21、隔离 worker 选测 4/4 和本地 verify。待最终复核与 CI。历史记录按原冻结复核。

Master selected the new configuration only. X now includes #13 and pins K2. Recursive retrieval, 21/21 focused checks including default F, 4/4 selected isolated worker tests and local verify passed. Final review and CI are pending. Replay historical evidence with the original freeze.

## 范围与首错 / Scope and first failures

依 Core 的 `docs/fix/fix_20261214_issue189_budget_memory.md`（R2 `61b8bf2`）及 S 接口，用离线样例验证验收项 8。旧版首次构造计划遗漏非空 opportunities，报 `V3_PLAN_INVALID`。补一个维护机会后得到旧版合成冻结摘要 `385a50cff433b552963f4793775489cf5d964168df4d81a674d8899e17bd7921`，初版 X 逐字复现。不是历史实测批次的摘要。

Core's R2 plan and S handoff scope X to criterion 8. The first synthetic plan omitted a required opportunity and failed with `V3_PLAN_INVALID`. With one maintenance opportunity, the baseline and first X revision produced the identical synthetic digest above. Historical runs retain their own digests and results.

旧版单独测试各层，避免合同首错遮蔽下游。给 `secretaryProfile(100000)` 加角色请求与推理后，`validateProfile` 报 `V3_PROFILE_INVALID`。把 12 个新增变量逐个与原 worker 正则比对，匹配 0。向 `checkSettings` 逐角色传新版配置和相等的模拟空输入及概览片段，五个均在配置比较报 `S_CONFIG_MISMATCH_<role>`。脚本用量输入为 99，Main 8192、摘要 8192 和 16384、对齐重试 8192 均误判 `EXCEEDED`。DTO 明确推理未知而流报 4 时，`cacheReport` 仍报 4。

The baseline checks were isolated to expose downstream failures. The strict profile rejected generation, the worker regex admitted 0/12 new names and all five new configs failed even with equal simulated empty and overview fragments. With a 99-token prompt, the script flagged four valid limits as exceeded. An explicit null reasoning count in diagnostics was overwritten by 4 from the wire.

初版 X 新测试首次 5/5，随后类型检查因模拟概览缺字段报 `TS2352`。补齐后 16/16。#13 归档副本首次 7 项通过，X2 导入缺 `core-identity.ts`，补齐期间另缺 Pi Agent 和状态目录。补齐后选测 11/11。这些结果都属于已替换的双轨版。

The first X revision passed five new tests, then hit `TS2352` on an incomplete overview fixture. Completing its fields yielded 16/16. A #13 archive passed seven tests before missing Core identity, Pi Agent and state catalog files blocked imports. Restoring the pinned source subsets yielded 11/11. Those figures describe the superseded revision only.

## 当前合同 / Current contract

仅受理五角色显式 `request-local-tokenizer-v3`。删除通用请求和共享重试参数。单个只读模块从角色配置生成 32 个环境变量，worker 逐项核对并检查实际 Core 策略。保留 v4/4 及严格 schema。按角色、档次、工具和上限核对预算，校验请求、终发、推理及缩减原因。诊断用量明确零仍为 0，推理缺失或冲突记未知，不二次计入总生成。

Only explicit five-role `request-local-tokenizer-v3` settings are accepted. Generic generation and shared retry settings are removed. One read-only module generates 32 environment settings. The worker checks each value and Core's policy. Diagnostics retain v4/4 and strict schema validation. The reader checks tiers, limits, tool reserve, requested and final generation, reasoning and reductions. Reasoning counts once, explicit zero survives and missing or conflicting diagnostic counts remain unknown.

| 角色 / Role | 旧版空输入请求和可用输入 / Legacy requested, usable | 新样例首档、重试与推理 / Fixture initial, retry, effort | 新样例首档空输入可用 / Usable | 新样例深比较及篡改拒绝 / Equality and drift rejection |
| --- | --- | --- | ---: | --- |
| main | 4096, 94880 | 8192, —, low | 86808 | PASS |
| task | 4096, 94880 | 4096, —, low | 90904 | PASS |
| summary | 4096, 94880 | 8192, 16384, low | 86808 | PASS |
| extraction | 4096, 94880 | 4096, —, low | 90904 | PASS |
| alignment | 4096, 94880 | 4096, 8192, off | 90904 | PASS |

旧版实际加载固定 Core，按 `secretaryBudgetEnv(secretaryProfile(100000))` 配置，逐角色两次计算 `requestBudget(model, [], {role})`，第二组经 JSON 往返模拟概览，与第一组深比较均相等。摘要与对齐的 `summaryOutputBudget` 均为 2048、4096。新样例使用显式 100000 输入、5000 安全、4096 工具（空输入不扣工具）。五个配置和七种档次均为合成。两组都没有查询在线概览。

The legacy check used real pinned budget functions with the default 100k profile. Two empty computations per role matched after a JSON round trip on the simulated overview side. Both legacy retry helpers gave 2048 then 4096. New fixtures set an explicit 100k input ceiling, 5000 safety and 4096 tool reserve when tools are present. All five new configs and seven tier cases are synthetic. Neither check queried a running overview.

```sh
npm ci --offline --ignore-scripts --no-audit --no-fund
npm run check
BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1 \
  node --import tsx --test --test-concurrency=1 \
  --test-name-pattern 'only the explicit|malformed generation|configured_budget|script cap|reasoning is a subset|explicit windows|invalid capacity|budget allowlist|lossless immutable|v2 worker|S refuses v3|S validates every|S restarts on concurrent|SDK and provider occupancy|evidence scope, wrong version|scripted occupancy' \
  test_case/offline/benchmark/measurement-v3-{generation,f,m,r,s}.test.ts
node_modules/.bin/prettier --check $(git diff --name-only 8e2acce HEAD -- '*.ts')
git diff --check 8e2acce HEAD
```

原单轨版（`03b1db2`）首次及最终定向运行均 15/16，跳过 0。类型、格式及差异检查通过。五组新测试覆盖角色变量、拒绝旧键、档次、冻结、预算、匹配但错误的 DTO、限制与终发冲突和用量。唯一失败为 [F 正向联调](../../../test_case/offline/benchmark/measurement-v3-f.test.ts)，默认旧指针与显式指定相同旧提交均报 `S_POLICY_VERSION`，实际 v2，要求 v3。保留原 32768 窗正例并增加 100000 窗，默认在第一窗阻断。

Both focused runs at `03b1db2` passed 15/16 with zero skips. Type, formatting and whitespace checks passed. Five new cases cover role settings, retired keys, tiers, freeze drift, matching but incorrect DTOs, wire conflicts and usage. The sole failure was F's positive integration check. Default and explicitly selected old pins both returned v2 instead of v3 and failed with `S_POLICY_VERSION` on the first window. The original 32768 check remains and 100000 was added.

## #13

单轨补丁直接应用到 #13 的归档时报 `contract.ts:50` 上下文变化。用 `git merge-tree --write-tree 03b1db2 0680062` 三方合成，无冲突，树 `353c40a1a5ae6a7c1d534bd235f307f3c6903f45`。从该树导出 test_case、package.json，按 #13 gitlink 导出两套 Core 的 src、package.json、API schema 及固定 Pi 的 packages/agent。在本树私有临时副本执行下列选测，17/17，跳过 0。含上述 X 样例，不合并分母。未改 #13。此处没有运行 F 的受测版本正例，#13 的 `a0c0bb3` 也需更新。

Direct patch application failed on changed context at `contract.ts:50`. A three-way trial merge produced the conflict-free tree above. An ignored archive with both #13 Core source subsets and pinned Pi Agent passed 17/17 with no skips. These include X tests. The original branch was untouched. The selection excludes F's target check. #13's `a0c0bb3` also needs repinning.

```sh
BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1 \
  node --import tsx --test --test-concurrency=1 \
  --test-name-pattern 'explicit windows|invalid capacity|lossless immutable|SDK and provider occupancy|evidence scope, wrong version|scripted occupancy|only the explicit|malformed generation|configured_budget|script cap|reasoning is a subset|I readback|paired schedule|continuous profile|variant, policy|native limits count entire JSON' \
  test_case/offline/benchmark/measurement-v3-{generation,f,m,r,readback,x2}.test.ts
```

## 初始交接方案 / Original integration handoff

以下记录换版前的交接方案。本地换版和远端发布现分开核验。常规测试中仅 F 离线测试可指定独立非部署 Core。使用已核准的绝对路径和 40 位提交，安装锁定依赖，初始化 Pi，保持检出干净。分别核验 32768 与 100000 两个窗的实际配置、两档结果和两组空输入。此入口不改变 worker、schema 或受测指针。

This earlier handoff predates the local pin change. Remote publication now has a separate check. Among the regular tests only offline F accepts a separate non-deployment checkout. Supply its approved absolute path and full commit, install locked dependencies and initialize Pi. Keep the checkout clean. This tests actual role settings, retry pairs and two empty computations per role at both windows. The runtime, schema and pins are unchanged.

```sh
BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1 \
  BENCHMARK_TEST_CORE_ROOT="$K_ROOT" BENCHMARK_TEST_CORE_SHA="$K_SHA" \
  node --import tsx --test --test-concurrency=1 --test-name-pattern 'budget allowlist' \
  test_case/offline/benchmark/measurement-v3-f.test.ts
```

1. I 用 `secretaryProfile(100000)` 和 `secretaryBudgetEnv(profile)` 建立独立读取样例。用 K 的 schema 校验实际 v4，向 [checkSettings](../../../test_case/online/benchmark/measurement/v3/secretary/budget.ts) 传入五角色的 Readback 及真实概览，逐角色记录深比较。向 `linkRequests` 传入 calls 与截获载荷，登记缺失项。
2. K 远端可取且获准更新后，同一提交更新 `sut/secretary-v3`、`sut.v3.lock.json`、[source.ts](../../../test_case/online/benchmark/measurement/v3/source.ts) 的 `pins.v3.commit` 及 F 固定版本断言。若 #13 先合入，从合入后的分支更新。核对 Pi、依赖清单与归一化锁文件，保留旧 v2 指针。取消两个测试覆盖变量，复验默认 F、类型、S 的隔离脚本联调及所需 CI。若需撤销，整体恢复先前代码、锁和原指针。

1. I uses the explicit 100k profile and generated environment for the reader fixture. Validate actual v4 data against K's schema. Pass all five readbacks and the actual overview to `checkSettings`, recording each equality. Bind calls and captured payloads with `linkRequests`, recording missing links.
2. Once K is remotely fetchable and repinning approved, update the four references above together. If #13 has landed, start from the merged revision. Verify Pi, manifests and the normalized lock. Keep v2 pinned. Unset both test overrides and verify default F, types, scripted isolated S integration and required CI. Roll back code, lock and gitlink together.

最初 X 未运行 worker 沙箱、PG、真实请求、#8、评分、全套测试或 CI。 / Initial X ran no worker sandbox, PG, live requests, #8, scoring, full suite or CI.

## I-X 开发树预联验 / Development integration before K

本节是准备期验证。Core 起始 HEAD `bcfb85ef3d439bd75e599d32896f151be256792a` 另有进行中的 I 变更。K 须以干净检出重新验证。X 代码为上表 `e5c91d9`。本机 Node 22.22.0、npm 10.9.4、PostgreSQL 18.6、Pi 0.87.0。私有回执含脚本和首错。独立 Unix socket、专用数据库、隔离 HOME 和临时目录，禁用全局 fetch，由内存 SSE 响应 Pi。各次都核对 PG 已停。未向模型服务发请求，未改受测指针。

This is a preparation run. Core started at the HEAD above with integration changes in progress. Repeat against a clean K. The reader used `e5c91d9` and the versions above. The private receipt preserves scripts and failures. Each run isolated its Unix socket, database, home and temporary files. Pi received in-memory SSE with global fetch disabled. PostgreSQL shutdown was verified after each run. No upstream model request or pin change.

1. 仅导出 X 的 `test_case/online/benchmark` 和包描述，在临时读取器的 v3 schema 位置放入 Core 的 `docs/api/v1/schema.json`。用 `secretaryProfile(100000)` 经 `secretaryBudgetEnv`、`workerEnvironment` 生成 32 键，给 Core 的 `test_case/offline/issue189/integration/roles.ts` 中 `withRoleEvidence` 注入该环境与 `deepseek/deepseek-flash` 的本地模拟地址。检查真实 App 概览和五个空预算，再由 `ApplicationService.query` 经 JSON 往返送入 `observeCore`，每页两项，读前后序列一致，零次重扫。新 schema 拒绝额外字段，能力版本漂移也被拒绝。
2. 独立读取 Core 的 `test_case/online/issue125/plan.ts`。五角色七档的请求、限制、推理及有效容量一致。X 显式 100000 输入、5000 安全，#189 实测计划采用未设输入、5% 安全及 `opencode-go/deepseek-v4.1-flash`。策略 ID 分开核对，计量器也不同。重试档只做预算试算。
3. 将截获的最终 JSON、模拟服务的用量和返回模型送入 `inspectRequest`、`budgetCheck`、`linkRequests`、`cacheReport`。对每角色另篡改概览的策略 ID 和诊断终发值，均被拒绝。

1. Export X's online benchmark code and package manifest to a private directory. Copy the candidate API schema into the exported reader's v3 schema location. Pass the 32 worker-validated settings and loopback catalog model above to Core's `withRoleEvidence`. Check five empty budgets against the live App overview. Feed JSON-round-tripped service queries through `observeCore` with two items per page. The sequence held steady without rescans. Invalid schema properties and a capability downgrade failed.
2. Resolve both environments independently against the role settings in Core's #125 driver. All seven tiers matched in requested and effective limits, reasoning and usable capacity. X uses explicit input and safety values. The live plan leaves input unset, uses 5% safety and has a different provider, estimator and policy ID. Retry tiers were budget calculations only.
3. Run the captured final JSON, scripted usage and served model through the four reader functions above. Altering the overview policy ID or final output diagnostic for any role failed.

| 检查 / Check | 开发树结果 / Development result |
| --- | --- |
| 调用 / Calls | Main 9, Task 1, Summary 7, Extraction 1, Alignment 1 |
| 原始字节及分段 / Exact bytes and blocks | 19/19, 260 semantic blocks, 251 wire chunks, 0 missing |
| Main | 9/9 unique Working Memory before a unique turn context |
| 脚本用量 / Scripted usage | 19/19, 18500 prompt including 52 cached, 40 output including 0 reasoning on Alignment and 3 elsewhere |
| 配置、脚本与 schema SHA-256 / Environment, script and schema hashes | `d07e69daaed4ea68b1bd8293f993ec55c18195c3314260b9456e9cbdc7e16cae` · `ecedc8a89760699477bfa4cd278b58e52eb11e102022f15b073f2fbf893dfa91` · `2dce281778400fa33966e467aa1baf09b59f87a65ea3e57fc101c976b995f693` |

**差异和首错 / Differences and failures**

- PG 首次启动因区域设置失败，设 `LC_ALL=C` 后恢复。最初的共享 helper 强制要求两种维护压力。X 用本地分词，没有触发压力，两种压力与退出仍由 Core M1 的专门测试断言。首次比较实测配置时，对照也使用了实测环境，导致输入上限读成 null，修正为逐套解析。
- 首次完整关联报 `S_WIRE_SEGMENT`。19 条均被多算两个空块。Core 已跳过未序列化的 `prompt_cache_key` 和 `prompt_cache_retention`，X 仍假定存在。[新增独立反例](../../../test_case/offline/benchmark/measurement-v3-generation.test.ts) 首次 0/1。修复后按 JSON 实际属性顺序计数，六项通过，未给旧版空块开例外。类型、格式及差异检查通过。与 #13 只读合成树 `0efebade82f8f842ca03de5348039abf596fb602` 无冲突，generation/F/M/R 选测 12/12，不含 F 版本正例。
- 保留四条观察提示。Alignment 不记录 resident input，列表和详情各报一次 `sources.status=unavailable`。两个 COMPLETE 周期没有 reason 和 first_error，维护视图报一次。工具 `memory_read` 只取 12891 个字符中的 `[3,43)`，owners 与 observations 的 `metadata.truncated=true` 合为一条。分页与请求证据完整，不据此推断完整回源或正常压力退出。

The first PG launch required an explicit locale. The helper originally asserted two pressure bands for every model. X's tokenizer reached neither. Core's separate M1 test retains both pressure and exit assertions. The first comparison incorrectly applied the live environment to both sides and read null on the X side. The corrected script isolates each calculation.

The first full link failed for every call. The reader added two empty blocks for absent Pi cache options. Core already skipped them. An independent failing test reproduced the drift. Counting serialized properties only passed all six generation checks and rejects added empty blocks. Type, formatting and whitespace checks passed. The read-only #13 trial merge above had no conflicts and passed 12 selected generation/F/M/R checks, excluding F's positive target test.

Four warnings remain visible. Alignment omits resident input IDs, reported in list and detail. Two COMPLETE cycles have no reason or first error. The partial memory read above sets the same truncation flag on owner and observation views. These warnings did not remove request evidence or pages. This fixture establishes neither full source retrieval nor pressure-driven exit.

## K1 本地换版 / Local K1 pin

2026-12-14 HKT · Node 22.22.0 · npm 10.9.4 · PostgreSQL 18.6 · macOS arm64

**换版前 / Before the pin change.** X `bbc39ea` 与干净 Core K1 联验，选测 20/20，其中 F 显式指定候选。双仓源码类型、归一化锁及依赖清单检查通过。独立 App 使用 K1 schema 验证概览、调用和详情，1/1 通过。五角色概览、七档预算、19/19 精确关联、260 个语义块、251 个字节块及四条观察提示与上节一致。重试档仅试算。保留原 K0、K1 私有回执。

X `bbc39ea` passed 20/20 focused checks with F explicitly targeting clean K1. The combined source snapshot passed type and dependency checks, including the normalized lock. The independent K1 App test passed 1/1 using its schema for overview and calls. The five roles, seven tiers, 19 exact joins, 260 semantic blocks, 251 wire chunks and four observer warnings matched the preparation record. Retry tiers were calculations only. Original K0 and K1 receipts are unchanged.

**本地来源 / Local source.** 从已核验的本地 Core 检出按完整 SHA 取得 K1，仅允许本地 Git 文件协议。保留 GitHub origin、子模块 URL 和原有来源校验。提交 `97f7fa9` 同步 `sut/secretary-v3`、[v3 锁](../../../sut.v3.lock.json)、[来源常量](../../../test_case/online/benchmark/measurement/v3/source.ts)与 [F 固定断言](../../../test_case/offline/benchmark/measurement-v3-f.test.ts)。v2 仍为 `873b66f4b906ff53a62476ff5dd1466649c427f7`，两套 Pi 均为 `16787ad5b2dc748047f314ca1bfe7708f30f54f3`。

Only local Git file transport was allowed when importing the exact K1 object from the verified Core checkout. The GitHub origin, submodule URLs and source checks stayed intact. Commit `97f7fa9` updated the gitlink, v3 lock, source pin and F assertion together. Both Pi revisions and the historical v2 pin are unchanged.

**首次失败和复测 / First failures and reruns.** 未设两个候选覆盖变量。切换后默认 F 等 20/20，包括 32768 与 100000 窗。隔离 PG 与 worker 首次 2/4。两个边界用量样例通过，Task 和 World 的 default、strict 因 `USAGE_UNKNOWN` 报 `UNRESOLVED`。默认脚本没有提示缓存，但省略了命中数。K1 对缺失保留未知。新反例首次 0/1，实收 undefined。提交 `d4c909a` 仅为 Secretary 默认合成用量写入 `prompt_tokens_details.cached_tokens=0`。显式用量、null、其他两臂与诊断判断不变。复测 21/21、隔离选测 4/4，均零跳过。类型、改动 TS 格式和空白检查通过。各隔离实例结束后核对停机。

With both candidate overrides unset, the first 20 focused checks passed including default F at 32768 and 100000. The isolated worker first passed 2/4. Both budget boundaries passed, but Task/World default and strict returned `UNRESOLVED` with `USAGE_UNKNOWN`. The script has no prompt cache, yet omitted the hit counter. K1 preserved that unknown. A new test first failed 0/1 with undefined. Commit `d4c909a` reports zero hits only on the default Secretary script. Caller-supplied usage, null, the other arms and diagnostics checks are unchanged. Reruns passed 21/21 focused and 4/4 isolated with no skips. Types, formatting and whitespace checks passed. Shutdown was checked for each instance.

~~~sh
unset BENCHMARK_TEST_CORE_ROOT BENCHMARK_TEST_CORE_SHA
npm run check
BENCHMARK_DISABLE_TARGET=1 BENCHMARK_DISABLE_JUDGE=1 \
  node --import tsx --test --test-concurrency=1 \
  --test-name-pattern 'scripted Secretary declares zero cache|wire segments|only the explicit|malformed generation|configured_budget|script cap|reasoning is a subset|explicit windows|invalid capacity|budget allowlist|lossless immutable|input whitelist|v2 worker|isolated lock|S refuses v3|S validates every|S restarts on concurrent|SDK and provider occupancy|native estimates and independent|evidence scope, wrong version|scripted occupancy' \
  test_case/offline/benchmark/measurement-v3-{generation,f,m,r,s}.test.ts
BENCHMARK_V3_S_RUNTIME=1 BENCHMARK_DISABLE_JUDGE=1 \
  node --import tsx --test --test-concurrency=1 \
  --test-name-pattern 'S scripted usage|S records a rejected R|S Task and World boundary' \
  test_case/offline/benchmark/measurement-v3-s.test.ts
~~~

**K1 发布建议（已更新） / Superseded K1 recommendation.** K1 联验时 GitHub 按 SHA 查询返回 422。此后仅做本地换版。发布前须由 Core 保留 K1 并从批准远端用新递归检出验证。建议 #13 先入 main，再在新基线上整合 X。换版前 X 与 #13 `0680062` 私有合成后切 K1，四处换版的试验树为 `934f13be622817aaa294d914d0754a2244be8d8d`。首次导出缺备用对象路径，修复后又缺副本自己的依赖，10/13。补入锁定依赖后类型与默认 F、generation 13/13。该试验早于合成缓存修复，未合并 #13。

The GitHub lookup by K1 SHA returned 422 at integration time. Only local import was attempted for this pin change. Before publication preserve K1 in Core history and verify a fresh recursive checkout from the approved remote. Prefer landing #13 first and integrating X on the resulting main. The earlier private trial merged pre-pin X with #13 `0680062` and then changed all four references to K1 in the tree above. The first export lacked the alternate object path. The next fixture lacked its own dependencies and passed 10/13. With locked dependencies, types passed and default F plus generation passed 13/13. This trial predates the cache fixture change and did not merge #13 into X.

用本地 X `d4c909a` 与 #13 试合成，K1 对象已在本机时 gitlink 可从 S2 快进。v3 锁、来源常量和 F 断言有三处冲突。整合时四处均保留 K1，保留 #13 功能和历史证据。重新核对实际合成提交、默认测试、隔离 worker、完整 verify、独立复核和 CI。本包未运行全套 benchmark、真实模型、#8 或远端 CI。各轮有重叠，分母不相加。

With K1 locally available the X `d4c909a` and #13 trial fast-forwards the gitlink from S2. The v3 lock, source constant and F assertion conflict. Keep K1 in all four places and retain #13 features and historical receipts. Recheck the actual combined commit with default tests, isolated worker, full verify, independent review and CI. This package did not run a full benchmark, external models, #8 or remote CI. The reported test groups overlap.

## K2 本地换版 / Local K2 pin

本节记录整合前的状态。远端与 #13 的后续验证见下一节。 / This section predates integration. See the next section for subsequent remote and #13 checks.

Core 在 K1 复核后补入未决发送恢复（F1）。以下均为 K2 独立结果。K1 的封存、失败和试合成结果单独保留。

Core added recovery for unresolved sends after the K1 review (F1). All results below come from K2. K1 archives, failures and trial merges remain separate.

**指定 SHA / Explicit SHA.** X `cf4f864` 的 F 显式指定干净的 K2，定向检查 21/21。双仓源码类型、归一化锁和依赖清单检查通过。按上文 I-X 步骤运行独立 App 1/1，使用 K2 schema（SHA-256 `f46e5ade8a6f337a2201b1cdc4fbddccdc009063ff0465d940ce8e64b6e4b1a3`）。100000 窗的 32 项设置、五角色概览深比较和逐角色策略 ID、终发值篡改反例均通过。与 #125 驱动比较七档预算 7/7，重试档仅试算。

X `cf4f864` passed 21/21 focused checks with F explicitly targeting clean K2. The combined source snapshot passed type, normalized lock and manifest checks. The independent App test passed 1/1 using the I-X procedure and K2 schema above. Checks covered 32 settings at 100000 tokens, deep comparison of five overview roles and rejection of each altered policy ID and final output value. All seven budget tiers matched the #125 driver. Retry tiers were calculated only.

| K2 读取 / K2 readback | 结果 / Result |
| --- | --- |
| 调用 / Calls | Main 9, Task 1, Summary 7, Extraction 1, Alignment 1 |
| 逐字节关联与用量 / Exact joins and usage | 19/19, 0 missing, 260 semantic blocks, 251 wire chunks |
| 观察提示 / Observer warnings | 4 · Alignment sources ×2, COMPLETE cycles ×1, memory_read [3,43) of 12891 ×1 |

**默认路径 / Default path.** 本地仅用 Git 文件协议取得完整 K2。提交 `d6dd004` 同步 gitlink、v3 锁、来源常量和 F 断言，保留 origin、来源校验、两处 Pi 和 v2。清除两个候选变量，复用上节命令，默认 F 等 21/21。首次并行预检的两次 `git write-tree` 争用索引锁，S 在测试启动前退出 128。串行重跑 S 4/4，零跳过。App 与四个 worker 的独立 PG 均已停机。另取脚本 worker 的 Main 诊断副本检查 K2 新字段 `outcome_unknown`。原样和两种合法合成结构均通过，五种非法结构均被拒绝。此项只检查 schema，未实测未决发送恢复。

K2 was imported by full SHA over local Git file transport only. Commit `d6dd004` changed the gitlink, v3 lock, source constant and F assertion together. Origin, source checks, both Pi revisions and v2 stayed intact. With both overrides unset, the commands above passed 21/21 focused checks including default F. Concurrent preflight calls to `git write-tree` contended for the index lock. S exited 128 before tests started. The serial S rerun passed 4/4 with no skips. The App database and four worker databases stopped. On a copy of a scripted Main diagnostic, K2 accepted the original and two valid synthetic `outcome_unknown` shapes and rejected five invalid shapes. This schema check did not exercise send recovery.

**发布前 / Before publication.** 建议 #13 先入 main，再整合 X。本地 `merge-tree` 比对 `d6dd004` 与 #13 `0680062`，gitlink 可快进至 K2，v3 锁、来源常量和 F 断言冲突。整合时四处一致保留 K2，保留 #13 功能与历史证据。K2 远端可取性未查，须确保远端保留 K2，再用全新递归检出验证。实际合成提交须重跑默认路径、隔离 worker、完整 verify，完成独立复核和 CI。本轮未合入 #13，未外发、运行 #8 或全套 benchmark。

Prefer landing #13 first, then integrating X on main. A local `merge-tree` comparison of `d6dd004` and #13 `0680062` fast-forwarded the gitlink to K2 and reported conflicts in the v3 lock, source constant and F assertion. Keep K2 in all four places and preserve #13 features and historical records. Remote availability of K2 is untested. Retain K2 upstream and verify a fresh recursive checkout. Rerun default tests, isolated workers and full verify on the actual integration commit. Independent review and CI remain pending. This round left #13 separate and made no external calls, #8 runs or full benchmark runs.

## 整合 #13 / Integration with #13

在 X `2964912` 上合并 main `fa23d956fe3ef32129b87375ba844153df29bcbd`，得到 `8b6313e`。在 v3 锁、来源常量和 F 断言中，#13 分别只改了旧 SHA。三处保留 K2，gitlink 从其祖先 S2 快进。双方共同修改的另外六个文件逐项比对了增删行，保留了 #13 的校准、生命周期、原生变体和脚本接口，也保留了 X 的新角色配置与用量边界。未改历史校准证据。

X `2964912` merged main `fa23d95` in `8b6313e`. In each of the v3 lock, source constant and F assertion, #13 changed only the old SHA. All three retain K2. The gitlink fast-forwarded from S2. Line comparisons across the other six shared files confirmed both sets of changes, including #13 calibration, lifecycle, native variants and script interfaces alongside the new role and usage checks. Historical calibration evidence is unchanged.

**取回 / Retrieval.** 首次 fetch main 遇 HTTP/2 帧错误，随后遇 TLS 错误，重试成功。首次全新递归下载遇到超时和 TLS 错误。另从本地整合提交新建空子模块检出，按每层 gitlink 从官方 HTTPS 远端独立浅取两个 Core 和两份 Pi 对象，未借用本地对象库。再执行 `git submodule update --init --recursive`，复用已安装且已核对锁的本地 npm 依赖，核对源码树与工作区。两处来源指纹均为 `7184b9d9c805d79a0234418d22129b37342b79c51c5290786e1749e4ce00e602`。类型检查通过后停止原下载重试。新检出另测默认 F 7/7。

The initial main fetch hit an HTTP/2 framing error and a TLS failure before succeeding. The first fresh recursive download encountered a timeout and a TLS error. In a separate checkout of the local merge, each empty submodule fetched its exact gitlink from the official HTTPS remote at depth one, including both Pi copies. The submodules used no local object stores. After recursive update, the fresh checkout reused installed npm dependencies checked against the lock. Tree and clean checkout checks passed. Both source fingerprints matched the digest above. After type checks passed, the redundant initial retry was stopped. Default F in the fresh checkout passed 7/7.

**本地验证 / Local checks.** 在干净整合提交清除两个 Core 覆盖变量，使用上文定向与 worker 命令。默认 F 等 21/21，隔离 worker 4/4，四个独立 PG 均已停机。`npm run verify` 总数、通过、跳过依次为 828/791/37，失败、取消、待办均为零。既有 C12b 故障夹具按预期写出 `stage-c-target-failure.json`，核对第 776 项后移入私有证据。定向测试与 verify 有重叠，各组分列。未实跑模型、#8 或重测 #125 历史校准。

The clean merge used the focused and worker commands above with both Core overrides unset. The focused checks passed 21/21 and the isolated worker tests passed 4/4. All four private databases stopped. The total, passed and skipped counts for `npm run verify` were 828/791/37, with zero failed, cancelled or pending. Test 776 intentionally generated a C12b failure receipt. It was moved to private evidence. The test groups overlap and are reported separately. No live models, #8 runs or historical #125 recalibration were performed.
