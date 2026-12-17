# 日志与复算

[English](audit.en.md) · [报告](report.md) · [计划及验证](../../fix_20261217_issue8_first_baseline.md) · [分类](classification.zh-CN.md)

UTF-8 日志是冻结结果的字段投影，序号只在本次发布内有效。可从公开表独立复算汇总。原文、私有标识及封印、解释器路径、凭据、原始流量均未发布。仅凭这些文件不能验证原始内容真实性或重新语义评分。

## 关联与计数

- [arms.jsonl](../../../../evidence/issue8-first-baseline/arms.jsonl) 按调度顺序列出 216 个工作 slot，相邻两臂组成一对，pair 从 1 至 108。lane 是系统，repeat 为 1 至 3。terminal 表示工作终态，evidence 为验据结果，first 保留执行器首错码，detail 依据封存细分两类首错，blockers 为可重叠的审计阻断项。
- [judges.jsonl](../../../../evidence/issue8-first-baseline/judges.jsonl) 按创建时间独立编号。slot 1 为唯一控制组（36 样本、42 项），2–210 为常规尝试。两份账本都记录 UTC+8 开始和结束时间、本机创建时间差 ms、事件与完成步骤数、wire 状态和捕获的 HTTP 码。http0 表示无 HTTP 回执，不能把不同阶段的数量混用。
- [items.jsonl](../../../../evidence/issue8-first-baseline/items.jsonl) 每个计划观察一行。arm 关联工作 slot，judge 关联读者 slot。arm 为空表示跨项，judge 为空表示无常规评分尝试。135 个匿名 item 号在两系统及 3 次重复中复用。同一冻结批次以 item 和 repeat 关联双方。原条件一致性及服务身份排除已在私有侧核验，公开日志不含条件摘要。
- instrument、load、track 及可重叠的 modules 是设计分层，rolling 是正式阶段。executed 和 observable 按正式采信证据计，static 表示材料检查。attempt 和 attemptReason 在宿主终判前记录，fault 为读者设施事件，host 为适用时的独立行动或效果判定，status 和 reason 是终判。空值表示无记录。gradingMissing 可与独立 FAIL 并存。
- [classification.jsonl](../../../../evidence/issue8-first-baseline/classification.jsonl) 的 n 关联工作 slot，obs.row 对应观察表 row，不能用重复的 item 号关联。798 项分支内观察保留原始执行及可观测标记，包括验据未获采信者。official 对应 rolling，atCut 表示观察时点的审计状态。证据层次和局部事件序号见[审计](classification.zh-CN.md)。
- [alerts.jsonl](../../../../evidence/issue8-first-baseline/alerts.jsonl) 按 slot 和原因列出 211 条首次告警，需同时用 lane 和 slot 关联。time 为监控发现时间，event 为臂内检测事件序号。secondary 表示与封存首错码不同的工作告警。[stages.json](../../../../evidence/issue8-first-baseline/stages.json) 记录 run、watch、check、score 和 report 的进程计时。

## 计算规则

- [results.json](../../../../evidence/issue8-first-baseline/results.json) 包含两系统各范围、分支内分层及重复稳定性。PASS 加 FAIL 得可判，再除以计划数得覆盖率。分母非零才计算 PASS 除以可判。某题在 3 次计划重复中同时出现 PASS 和 FAIL 计 1 组翻转。模块计数可重叠。双方均通过的 3 个静态检查无服务批身份，最终入选 0 对，差值为空。
- [usage.json](../../../../evidence/issue8-first-baseline/usage.json) 按 lane 提供 all 和角色分行，汇总全批时只加 all 行。每个 HTTP 200 有用量。prompt 等于 cached 加 uncached，reasoning 已包含在 completion 内。reasoningFallback 是使用补充推理字段的回执数。listUSD、debitUSD 只加已知金额。promptP50、promptMax 是输入长度。firstByteMs、elapsedMs 按 HTTP 200 回执升序取第 50 和 95 百分位，序位向上取整。无值组为空。分位数不可相加。
- [SHA256SUMS](../../../../evidence/issue8-first-baseline/SHA256SUMS) 覆盖八个公开数据文件。在仓库根目录使用 Python 3 和 shasum，最后一行应为 USED 40 和 COMMITTED 2。

```sh
cd evidence/issue8-first-baseline
shasum -a 256 -c SHA256SUMS
python3 - <<'PYTHON'
import collections, json
def read(name):
    with open(name + '.jsonl') as f:
        return [json.loads(line) for line in f]
a, j, r, g = map(read, ['arms','judges','items','classification'])
assert (len(a), len(j), len(r), len(g)) == (216,210,810,216)
assert len({(i['lane'], i['item'], i['repeat']) for i in r}) == 810
assert sorted(i['judge'] for i in r if i['judge']) == list(range(2,211))
for system in ['secretary','prokbot']:
    for within in [True,False]:
        rows = [i for i in r if i['lane']==system and bool(i['arm'])==within]
        counts = collections.Counter(i['status'] for i in rows)
        assert len(rows)==(399 if within else 6)
        print(system, within, len(rows), counts['PASS']+counts['FAIL'], counts)
obs = {o['row']:o for arm in g for o in arm['obs']}
assert len(obs)==798
u = [obs[i['row']] for i in r if i['arm'] and i['lane']=='secretary'
     and i['rolling']=='unknown' and i['executed']]
assert len(u)==42 and all(o['completeCycle']==1 for o in u)
print(collections.Counter(o['atCut'] for o in u))
PYTHON
```
