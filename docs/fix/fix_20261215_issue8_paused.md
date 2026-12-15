# #8 · I9 暂停恢复后的预算验证

[English](fix_20261215_issue8_paused.en.md) · [P9 主计划](fix_20261215_issue8_feedback.md) · [索引](README.md) · [离线实施记录](evidence/issue8-formal/I9-paused.md)

2026-12-15 HKT。R3 合并稿。由本机 Claude Code 独立复审，结论为计划 PASS_PENDING_CI。R1 未证明隐藏的模型参数，R2 未证明 roleModel 保持参数不变，均要求修订。R3 以锁定源码和下述黄金测试解决。此结论只覆盖计划。

分支 `codex/issue8-p9-feedback` 指向 main，起点 `d8136e8af57e5a88a603115f548fe8a9d2540cd7`。Core 固定为 `0cf1b6f703485298998689cb74fd36e6f7c4058a`，递归 Pi 为 `16787ad5b2dc748047f314ca1bfe7708f30f54f3`。下文 F、V 为 [formal](../../test_case/online/benchmark/measurement/formal/) 和 [v3/secretary](../../test_case/online/benchmark/measurement/v3/secretary/)，C 为锁定 Core 的 `src/pi_secretary/src`。

## 证据与边界

已停的合成压力用例在同域暂停、恢复并走完动作后，读取器报 `NATIVE/MALFORMED`。F/host/isolation.ts 将每次 boot 都同最终概览比较。V/worker.ts 以采集服务地址配置模型，C/budget.ts 将地址纳入策略摘要。恢复时 H2 新开端点可以换址，进程内计划重启沿用原端点。该误拒早于 P9。压力不足仍独立阻断选窗。保留原始失败和 W01–08 的封停状态，未启动部分不补判。

## 工作包与验收

1. **独立投影。** 只在正式 Secretary 配对路径收紧启动门槛。主机在允许投递前按冻结顺序验证 main、task、summary、extraction、alignment 各一份回读。只接受锁定的 opencode-go 配置，worker 端点必须等于当前采集地址。按 C/budget.ts 和 request-fingerprint.ts 的生产顺序，用 UTF-8 JSON.stringify 和 SHA-256 复算 `{config, role, policy, output, model, vision_profile}`。独立从已核对的 profile、固定常量和目录构造 config、generation_policy、输出三元组，逐字节比较。仅支持空请求 initial 档、原始输出、无业务限额、无降档、无视觉配置。保留 estimatorProfile、0.05 安全比例、显式 reasoning、retry 空值、维护档位和 main 记忆版。沿用 checkSettings，不复制分词和请求预算算法。
2. **模型输入。** 使用 pi-ai 0.87.0 内置目录，task 取 task，其余取 main。原始 Go 目录和 off=null 必须匹配。映射 off 为 none，保留键序。按生产顺序覆盖 provider、api、baseUrl、model、contextWindow、maxTokens、compat、reasoning、thinkingLevelMap、samplingParams、input、inputLimits，严格区分缺失与 null。用固定非地址标记代替 baseUrl 后锁定完整投影摘要。C/model.ts 的 roleModel 保持对象引用，流式参数延迟设置。离线冻结两个实际输入对象，验证返回引用、未改动和 modelPolicy 字节，再逐个比对五个实际空预算。变异每个配置、策略、模型和嵌套成员、键序、输出与视觉字段。Core 或目录变更须重新复核。生产读取器不加载 Core。
3. **端点回执和版本。** 与投影并行开发。仅在 Secretary 配对的 endpoint-stopped 新增私有 secretaryPolicy。用 formalDigest 提交 `{version,freeze,domain,epoch,boots}`，epoch 取真实 H2 启动序号。依序提交每次启动的 generation、instance 和每角色的 role、raw、stable。关闭时只取本轮引用，再按真实地址验证 raw，stable 只替换地址。无法提交则写 null，保留首错和原清理流程。未确认停机保留所有权。离线用已封存的 raw 和复算 stable 对照独立封印下的主机回执。回执不能恢复地址，也不是签名。不增加地址、密钥、请求或单项投影的持久化。nativeEvidence 加入 captureBudget 为 capture-budget-v1，两臂重新冻结。保留 formal-seal-v1、native-store-v2 和 feedback-v1，拒绝旧件和混搭。
4. **隔离和恢复。** 复用 H2 时间线、journal 的恢复与预留验证，以及 replayNative 独立验证的代次、身份、水位、账本和停机。每轮开关端点和单域完整闭合。首次准备在 open 预留内，恢复准备在下一预留之前。替换只准在计划 restart 预留内且先有 restart-stop。每代必须有快照，准备允许零调用。同一采集内回读全等，跨已证实暂停只准 raw ID 改变或保持。逐份核对概览、阻断帧、成功重试末帧、检查点和快照引用。close 仅含停止状态。按 wire 序号和 ID 将请求、在途、回执、保存记录关联至原代次。生成策略和输出同空请求时核对本地 ID，重试和收窄输出保留原校验。保留累计末次调用对账。清理可验证尚未写 exit 的闭合前缀，恢复前必须已有真实 PAUSED 和有效恢复证明。沿用首个恢复动作的反馈保守拒绝。
5. **串行验证。** 先用新合成 H2 复现旧失败，再验证单次和多次暂停、同址复用、紧邻重启、重复序号、阻断、重试、导出重建。重新封印错误的角色、策略、同采集漂移、跨代拼接、帧、快照、预留、回执、所有权和停机，要求明确拒绝且不可继续。测试缺失、null、借用摘要及无 PAUSED、ACTIVE、FAILED、FINISHED。无凭据、双通道禁用下做离线定向验证、类型检查和 diff 检查。保留首错和未测边界。
6. **集成另验。** 实施复核和调度交接后由 I9 独占控制器、PG18、Lima、脚本回环和 P9 §6 串行回归。新版本、新域重冻，按正常入口检查 stock、状态、同域暂停恢复、重启、双臂、反馈、诊断、恢复、压力不足和迟到控制，再双禁用复读。发现误放、重复动作、漂移、停机不明即停。撤回只回退候选代码和锁，保留证据和运行域。这段 I9 复跑使用 128000，沿用产品、材料、传输、重试权、计时和评分。后续 200000 D9 另见[主记录](fix_20261215_issue8_feedback.md)。CI、真实派发授权、评分、合并和关闭另行决定。

### 实施复核增补

首个 open 预留前可响应停止。仅在尚无域、动作、调用或其他观察时，接受通过端点关停验证、绑定当轮序号和空 boot 列表的暂停。可连续发生。恢复须逐轮核验 PAUSED 并确认目标目录仍不存在。空暂停不计作中途干预，不改变压力和评分口径。见[复核与测试](evidence/issue8-formal/I9-paused.md)。

### 128000 执行交接

修订头 `e1b5382` 只续验已启动的压力对照。S 暂停恢复后越过原封存阻断并达到 34/34，其他七组未复跑。保留首次失败，完整验收仍待独立核对。[I9 回执](evidence/issue8-formal/I9-paused.md)
