# LongMemEval-S cleaned 独立双臂实验

[English](longmem.en.md) · [计划与验证](fix/fix_20261217_longmem.md)

同一题在 Secretary 和同款 Flash 裸模型之间比较端到端效果。两臂可分开执行。工作入口只发工作请求，评分入口只读已封存数据。外部公开成绩只在落盘后作背景参考。本地盲评与公开成绩的协议不同。

## 准备独立检出

使用非部署、无路径别名、Git 干净的 benchmark 检出，Node ≥22.19、PostgreSQL 18、Git、Python 3。原生试验需要 macOS sandbox-exec 或 x86_64/aarch64 Linux 的 Landlock ABI ≥4。全套构建和历史命令另需旧 gitlink，以下命令均无需。产品仅用 Core 自身依赖的 pi_resource，勿在 Core 中另装依赖或写入文件。

~~~sh
umask 077
mkdir -p .local/benchmark/longmem .local/test-credentials
npm ci --ignore-scripts
git clone --no-checkout https://github.com/ExplodeCode6324/Secretary.git .local/longmem-core
git -C .local/longmem-core checkout --detach 6b12f72597a1ca78cfd7f071fb059225f49cfe5e
git -C .local/longmem-core submodule update --init --recursive
curl --fail --location https://huggingface.co/datasets/xiaowu0162/longmemeval-cleaned/resolve/98d7416c24c778c2fee6e6f3006e7a073259d48f/longmemeval_s_cleaned.json -o .local/benchmark/longmem/longmemeval_s_cleaned.json
node --import tsx --test test_case/offline/benchmark/measurement-longmem.test.ts
LONGMEM_NATIVE_TEST=1 node --import tsx --test test_case/offline/benchmark/measurement-longmem-native.test.ts
~~~

下载也可用本地同字节副本。plan 校验 SHA-256 d6f21ea9d60a0d56f34a05b609c79c88a451d2ae03597821ea3d5a9678c3a442。最后一条是原生 PostgreSQL 和回环脚本测试，用临时新批次、无密钥且不访问模型，包含一次直读、冲突题、幂等和模拟评分。计划与验收不能证明记忆质量。

## 工作

在 .local/test-credentials 放独立工作密钥 work.key 和已有身份回执 work-before.json。回执提供真实的 workspace、account、source、带时区的 at、sameHermesGo=true、model=deepseek-v4.1-flash、endpoint=https://opencode.ai/inference/go/openai/v1/chat/completions。只确认身份，不查余额。禁止使用部署密钥或在命令行传值。私有目录 0700，文件 0600 且无硬链接。配置和标签文件均置于 .local/benchmark 内。给每个新实验一个唯一批号，以下例子计划 dev，截止时间自计划配置生成后七天。

~~~sh
umask 077
node --input-type=module <<'JS'
import {writeFileSync} from "node:fs";
const config = {
  batch:"lm-dev-01", split:"dev", route:{kind:"go"},
  credential:{key:"work.key", billing:"work-before.json"},
  deadline:new Date(Date.now()+7*86400000).toISOString()
};
writeFileSync(".local/benchmark/dev.json", JSON.stringify(config), {mode:0o600,flag:"wx"});
JS
env -i HOME="$HOME" USER="$USER" LOGNAME="$USER" LANG=en_US.UTF-8 PATH="$PATH" npm run benchmark -- longmem plan .local/benchmark/dev.json
~~~

开发集 dev 6 题、独立 smoke 50 题、full 500 题，严格时间子集分别 5、44、424。full 含曝光的 6 道开发题，沿用独立实验编号，不能将开发结果转为正式成绩。选择器按计划位置从 1 起，省略会领取整份计划中本臂未触达题。以下命令会向真实服务派发。先确认无其他实例使用同一工作账号，逐条检查结果后再发下一条。

~~~sh
env -i HOME="$HOME" USER="$USER" LOGNAME="$USER" LANG=en_US.UTF-8 PATH="$PATH" npm run benchmark -- longmem run lm-dev-01 1,4
env -i HOME="$HOME" USER="$USER" LOGNAME="$USER" LANG=en_US.UTF-8 PATH="$PATH" npm run benchmark -- longmem direct lm-dev-01 1,4
~~~

run 每题一个空域、独立 PG 和工人。按数据集原序投递每段历史的 ENVIRONMENT imported_note，含匿名来源、原始时间、精度和角色内容，不传证据标注。最后以 user_message 提问。历史时间按 UTC 解释并只写在文本中，Core 的接收时刻和维护时钟仍取实际时间。禁止直写记忆库。保留重复、逆序、未来会话和空文本。严格子集只在重算时按原时间比较，不改题或再次调用。只有当前问题对应循环的完整持久化终答成为预测。Core 自带系统提示、空域沙箱工具与分页资源，world profile 开、recall shadow，维护 8 回合或 60 秒、最小间隔 120 秒，压缩目标/常规/强制 0.3/0.6/0.8。

direct 按双换行拼接同一历史 JSON 和相同的 Current question 日期行及问题，单条 user、无额外系统词、工具、检索或记忆，一题一次独立请求。共用工作身份、OpenCode Go、deepseek-v4.1-flash、1M 窗、thinking disabled、8192 主答上限，采样沿用服务默认值。H2 传输复用 Secretary 主答预算，直读轨标为 longmem-direct，不启动 Core。两臂系统提示、维护与总计算量不同。回执的实服名称和版本缺测均披露。

同检出持锁串行。原批次之前已完成 Secretary 时，可以在升级前先保留原树，在另一相同条件的独立检出导入已封证据与计划，只运行 direct。它单独冻结当前 benchmark，绑定原始计划摘要和相同工作身份。不同检出之间没有共享锁，切勿并发。未知派发、设施、身份或隔离异常立即停，退出码零也须看逐题 result、first 和缺测。明确的单题业务故障保留后继续。中断后先确认无遗留进程或未决请求，仅用原冻结检出继续未触达题。任何已有目录（包括预留但可能尚未发送）均会跳过。不要清目录或复制运行域来续跑。

## 离线导出与内部盲评

~~~sh
npm run benchmark -- longmem report lm-dev-01
npm run benchmark -- longmem direct-report lm-dev-01
npm run benchmark -- longmem blind lm-dev-01
npm run benchmark -- longmem compare lm-dev-01
npm run benchmark -- longmem compare lm-dev-01 .local/benchmark/labels.jsonl
~~~

report 与 direct-report 分别输出标准 question_id、hypothesis JSONL。watch lm-dev-01 可在独立终端轮询已封存的 Secretary 题，部分计划手动 Ctrl-C。blind 输出打乱且隐藏臂名的 JSONL。仅将该文件交独立内部评分员，每行含 id、question、reference、hypothesis、rubric。不要交盐、映射、原报告或历史。评分通道可独立运行，导入和报告命令本身不联网、不启动裁判。先用无标签 compare 查看覆盖，再用最后一条导入完整标签快照。每行示例如下。

~~~json
{"id":"<opaque id>","label":true,"model":"internal:example","settings":"reasoning_effort=high"}
~~~

标签为 true、false 或 null，同一文件内模型和非空设置相同。缺行和 null 保留未判，重复或错误 id 拒绝。score lm-dev-01 [文件] 也可对单独 Secretary 预测导入 question_id、hypothesis、autoeval_label.model 及布尔 autoeval_label.label 的内部结果。外部标签声明由评审方确认。报告区分计划分母、覆盖、已判正确率、已确认正确占计划比例、各题型、拒答题、时间冲突、失败来源、双臂同时可判的交集及胜平负。未判不能当错。每臂分别报告请求、时延、缓存、使用量和费用字段覆盖，usage.cost 与 usage.opencode.list_cost 分列，缺测为空，均非账单。

## 保留和复算

私有归档包括 .local/benchmark/longmem/runs/<批号>（含直读冻结、各题 end.json、盐和报告）、标签、原始 S 文件及 .local/benchmark/formal-v1/{lm,ld}-<批号>.<序号> 的完整已封目录。保持相对位置和权限，另存精确 Git 头。复算可在新检出用 npm ci 后运行，无需工作密钥、PG、运行时 home 或 controller.lock。工作不跨机续跑。工作目录 .local/benchmark/secretary-formal/<domain> 只在原机保存；不要迁移运行中实例、权限文件或秘密。按小样实际磁盘和墙时规划容量，逐题数据差异会影响外推。

未来大批可按题释放空间。仅在该题已正常停域、end 与 seal 摘要一致、确认归档无明文密钥、远端完整复算相同预测及用量、保留故障诊断所需原件且获清理授权后，可删除该题 .local/benchmark/secretary-formal 下精确对应的已停目录。此举不影响封存复算。运行中、停机不明或待查故障的域保留。批次进行中保留本机计划、逐题 end 和 formal-v1 原件以防重复派发。本轮开发测试原件全保留。
