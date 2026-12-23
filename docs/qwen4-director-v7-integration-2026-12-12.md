# Qwen4-35B-A3B V7.2 双脑导演微调服务接入说明（2026-12-12）

## 1. 背景与双脑分工

针对 93 部 B 站群像冷面喜剧标杆视频（`我要吃蛋炒饭饭`）微调 `Qwen/Qwen4-35B-A3B` 的实验验证表明：MoE `GatedDeltaNet` 在长 `<think>` 链下经过 `r=32` LoRA 会产生隐状态漂移与梦境式逻辑跳跃，而关闭思考链直接出分场剧本时则具备极佳的冷面喜剧演出质感。因此生产接入采用 **V7.2 双脑协同（Dual-Brain）**：

- **极速混合双脑（`qwen4-director-v7-gemini4-hybrid`）**：
  - **Stage-1 云端旗舰编剧脑（Google `Gemini 4`，默认 `gemini-4-argon`）**：负责灵感选题筛选、多轮聊天共创（支持图片与视频多模态参考）及四拍物理因果蓝图补齐；
  - **Stage-2 云端 A100 演出台本脑（`qwen4-director-v7-lora`）**：Colab A100 默认开启 `--lora_only_merged` 原地合并 V7 `checkpoint-epoch4` LoRA 权重（消除 130 层 PEFT 动态前向钩子开销）+ Triton `flash-linear-attention` 融合算子，强制 `enable_thinking: false, reasoning_effort: "off"`，零思考漂移直出标准分场剧本（Colab A100 实测约 30–50 秒，AutoDL `vLLM` 实测约 10–15 秒，实际耗时随实例负载波动）。
- **备选纯 A100 双脑（`qwen4-director-v7-dual-brain`）**：Stage-1（`qwen4-director-v7-base` 未合并原生基座）与 Stage-2（`qwen4-director-v7-lora`）均在云端 A100 上执行（启动云端服务时需设 `DIRECTOR_V7_LORA_ONLY_MERGED=0`；纯 A100 双脑共创仅接受纯文本输入，附带图片/视频参考时须切换为混合双脑模式）。

## 2. 本地导演台与资料库调用链

- **供应商、型号与默认选择条件**：供应商 ID 为 `DirectorV7`，前端「模型设置」中专用于 **故事规划（`storyPlanner`）** 阶段开放选择型号 `qwen4-director-v7-gemini4-hybrid` 与 `qwen4-director-v7-dual-brain`，不污染 `QWEN_BASE_URL` 及其他多模态/分镜阶段；**剧情终审精修（`storyPlannerReview`）** 始终走独立通用文本导演模型（默认 `Gemini 4` `gemini-4-argon`，也可在模型设置中切换 `Claude` / `Qwen` / `MiMo` 等），禁止用静态内置文案冒充终审。服务端默认型号优先级（`src/config.js`）：显式设置 `DIRECTOR_V7_MODEL` → 未设置但存在 `GEMINI_API_KEY` 时默认 `qwen4-director-v7-gemini4-hybrid` → 否则默认 `qwen4-director-v7-dual-brain`。
- **独立选题分支与调用预算**：
  - `src/workflow.js` 在普通故事规划选题流程之前进入 `DirectorV7` 独立分支并返回结果（前端选 `DirectorV7` 时默认请求 2 条选题，不走普通规划的故事引擎抽样）；
  - 调用预算按子步骤分别控制：选题收集最多 `maxCalls <= 3` 次补齐请求数量；成稿前按需执行 1 次 Stage-1 蓝图补齐；Stage-2 台本生成与 `lintDirectorV7Script` OOC 纠偏合计最多 2 次调用（仍违规显式报 `ModelPipelineError` `502`，绝不静默放行）；开启终审后，交由独立 `storyPlannerReview` 导演模型执行「戏眼提炼（`storySoul`）+ 定制画面表现力升维（`creativeEdits`）+ 节奏瘦身（`cuts`）」，并在终审落笔后**二次过 `ensureDirectorPlanDraftPolishContract`（原文锚点与改动落实校验）及 `lintDirectorV7Script` 角色/分场红线校验**。
- **权威事实与契约校验**：
  - `src/director-v7-client.js` 直接通过 `DirectorPlanLibrary.current(series)` 读取最新修订版人物与设定卡，不截断关键 OOC 条款；
  - 纯文本五段蓝图、共创标签块与分场台本在本地确定性结构化后，统一通过既有严格 Schema 契约（`ensureDirectorPlanTopicsContract`、`ensureDirectorPlanTurnContract`、`ensureDirectorPlanDraftContract`、`ensureDirectorPlanDraftPolishContract`），且选题阶段额外过 `lintDirectorV7TopicCandidate`（带 `recentTopics` 完整机制摘要防撞车，硬拦截「禁止离开某载体→带载体移动」同构换皮、「全身石化/变灰石化」套路收尾、同批次重复石化及人物卡示例台词原句照抄）；
  - `lintDirectorV7Script` 动态提取人物卡中的短句字数上限、「别人抱不动，唯独 X 抱得动」、「坚称没胖/禁 200 斤承重梗」及禁用词，并强制核验 **3–5 场紧凑上限（防 6+ 场碎切注水）、蓝图字面禁令物理载体在第 1 场叮嘱台词落地（如「不准离开椅子」绝不缩句丢掉载体词）、平行切场 `A→B→A` 角色零无离场瞬移、以及 82 集训练集高辨识度原话台词防跨集背诵复读**（排除作者 `lockedDialogue` 与上游显式引用），首轮违规时附带精确诊断自动触发最多 1 次重写。
- **下游无缝衔接**：导演台点「采纳并填入」或「填入并拆镜头」后，分场剧本正文直接回填左侧剧情入口，走既有 `/api/production/run/story/start` → `Visual Guardrails` → `Full Story` → `Animation Plan 4.0`。

## 3. 云端一键启动与 `.env` 切换

云端推理脚本与私有权重归档说明位于 [scripts/qwen4-director-v7/README.md](../scripts/qwen4-director-v7/README.md)：
- **Colab A100 80GB 临时隧道**：运行 `scripts/qwen4-director-v7/colab_start_server_cell.py`（或带 V7 权重的私有单文件启动器，自动管理加载与 `cloudflared` 隧道）。
- **AutoDL / RunPod 常驻服务**：运行 `scripts/qwen4-director-v7/vllm_start.sh`（支持 `MODE=ple80` 单卡 80GB 或 `MODE=vllm` 多 LoRA 常驻）。
- **Stage-2 蒸馏至本机 `Qwen3-14B Q4_K_M`（Apple M4 16GB 离线运行）**：参见 [scripts/qwen3-14b-v7-distill/README.md](../scripts/qwen3-14b-v7-distill/README.md)，混合双脑下保持 Stage-1 走 Gemini 4，将 `DIRECTOR_V7_BASE_URL` 指向本机 `llama-server` 即可。

本地 `.env` 配置项：
```dotenv
DIRECTOR_V7_BASE_URL=https://xxxx.trycloudflare.com/v1
DIRECTOR_V7_API_KEY=可选Bearer密钥
DIRECTOR_V7_MODEL=qwen4-director-v7-gemini4-hybrid
DIRECTOR_V7_BASE_MODEL=qwen4-director-v7-base
DIRECTOR_V7_LORA_MODEL=qwen4-director-v7-lora
DIRECTOR_V7_STREAM_IDLE_TIMEOUT_MS=180000
```

## 4. 微调演进脉络与喜剧数据质检红线（2026-12-02 ～ 12-12 实证归档）

> 本节归并自 2026-12-11 三方微调联席会议记录，保留已进入 V7 双脑架构与数据质检链路的实证结论（当时探索的 `Qwen3-14B` 本地主线已被后续 93 集云端 V7.2 双脑方案替代）。

1. **早期微调踩坑与训练数据铁律（2026-12-02 Gemma 4 12B 复盘）**：
   - 高学习率与弱裁剪会导致数值炸梯度（`grad_norm` 曾飙至 411.99，模型只学到外壳格式而喜剧节奏倒退）；
   - 少量原片在训练集中高频重复且硬绑特定 IP 名词会导致严重**跨 IP 记忆串台**（写原神角色冒出星铁道具），必须显式拆出「结构化人设卡（底色 / 偏执触发条件 / OOC 禁区）」作为条件输入，严格隔离留出验证集（如固定 `ep05/14/23/32/41` 不进训练），并避免把互相冲突的大纲/成稿指令拼入同一提示词；
   - 微调语料一律采用**纯文本分场剧本与大白话蓝图**，不在权重层死抠复杂 JSON 转义，由本地客户端确定性结构化后再走严格 JSON Schema 校验。
2. **本地硬件实测与路线演进（2026-12-11 ～ 12-12）**：
   - Apple M4 16GB 本机实测：`Qwen4-35B-A3B` 量化 GGUF 在 `strata-poly` 下短请求仅 `2.48–3.9 tok/s` 且无无损 LoRA→GGUF 合回闭环；`Qwen3-14B Q4_K_M` 在 `llama-server -c 4096 -fa on -ctk q8_0 -ctv q8_0` 下可稳定离线跑出 `7.3–7.8 tok/s`（本机 `reports/model-backups-2026-12-12/` 仍保留该批 14B 对照权重）；
   - 扩展至 93 集标杆语料后，云端 A100 `Qwen4-35B-A3B` 关闭思考链的 Stage-2 演出台本上限显著胜出，最终定型为现行 **V7.2 双脑云端推理（混合 Gemini 4 或原生基座编剧 + 合并 V7 LoRA 台本）**。
3. **画布失败样本诊断与喜剧创作五条质检红线（2026-12-11 联合解剖与用户实审）**：
   - **根治“物理冷暴击降级为小区温情小品”**：标杆原片靠角色超规格设定降维干蠢事与每 10 秒反常识视觉冷暴击（零温情圆场），而非换路人甲乙也能照演的日常误会绘本，也不靠塞满 Q 版脑补气泡和七段 KPI 装饰凑时长；
   - **常识穷尽 / 反刻意法则（用户实审铁律）**：角色遇到阻碍时必须**先走 100% 符合正常人直觉的解法**（如猫堵门先拿猫条引猫），再因角色自身性格软肋把正常解法自然带偏（护猫狂魔舍不得猫跑累反而把猫喂得更瘫），严禁为了抖段子跳过正常解法造成前后逻辑自相矛盾；
   - **硬质检标尺**：① 标题 ≤ 19 字且严禁提前泄底唯一包袱；② 动作行密度 ≤ 17 字/秒，拒绝无状态变化的散文堆砌；③ 匿名换角检验（换成普通路人不能原样成立）；④ 结尾保持冷面留白，禁强行和解与温情总结。

## 5. 2026-12-20/21 魔丸本体 V4 升级、本机混合 Stage-2 直出与 15 部原片分镜对齐

基于用户对标 90+ 部参考原片（`/Volumes/MacOS/学习`）与生产会话（`plan-397a5a9344f74883`、`plan-12d9713bed8a41e0`、`plan-13aff7bcd46941c3`）的实测审片，在实验分支 `feat/mowan-comedy-soul-v4` 完成以下架构与规则闭环：

1. **资料库多元切口轮换与跨班底故事引擎松绑**：
   - `library.sqlite` 为常驻角色写入 4–5 维正交 `多元喜剧切口轮换库`（保持 `人设与OOC红线` 第一顺位），单集只取 1 个切口；
   - `src/director-plan-story-engines.js` 与 `src/director-plan-library.js` 默认优先抽取与当前班底角色词零重合的跨班底引擎（`prioritizeCrossCastStoryEngines`），对内置 `isSeed` 引擎剥离多角色槽位（`roleDynamics` / `infoGapPattern`），默认推荐 `engineId: ""` 直接从人物卡长出单根直球真因果。
2. **全入口 8 集特征梗自动冷却锁与确定性红线（Topics / Turn / 散句补蓝图 / 通用规划）**：
   - `HIGH_SALIENCE_COMEDY_MOTIFS`（13 类高辨识度奇观/技能梗，如丰饶复活绿花、拧发条暴走、言灵逼供、翻垃圾桶、歪小保底、砍一刀等）对最近 8 条 `topic_history` 与同批候选生效（作者显式点名或当前会话已拍板项自动豁免）；
   - `lintDirectorV7ConceptRedlines` 统一接入 `createTopics`、`createTurn`、`createDraft` 内部 `needsStage1Blueprint` 补蓝图分支以及 `src/workflow.js` 非 V7 选题/对话链路，硬拦截冷却期内重复梗（`DIRECTOR_V7_TOPIC_MOTIF_COOLDOWN`）、单集双大梗（`DIRECTOR_V7_TOPIC_DOUBLE_GIMMICK_STUFFING`）、死物说话人（`DIRECTOR_V7_TOPIC_INANIMATE_SPEAKER`）、无常识伪逻辑搭桥（`DIRECTOR_V7_TOPIC_PSEUDO_LOGIC_STITCHING`）与三次元家务惩罚软收尾（`DIRECTOR_V7_TOPIC_BLAND_CHORE_ENDING`）。
3. **本机 `127.0.0.1:8081` 混合模式 Stage-2 切换为云端 Gemini 4 冷面直出 + 终审纠偏**：
   - 当 `DIRECTOR_V7_BASE_URL` 指向本机 `llama-server` 4-bit 量化回环地址（或 `stage2Backend === "gemini"`）且处于 `qwen4-director-v7-gemini4-hybrid` 时，Stage-2 通过 `GeminiClient.requestCompletion({ responseMimeType: "text/plain" })` 直连云端 Gemini 4（`STAGE2_GEMINI_DEADPAN_SYSTEM_PROMPT`），跳过本机 4-bit 14B 量化小模型（成稿耗时由 ~6 分钟缩短至 ~45 秒）；保留云端远程 A100 V7 LoRA 地址直连分支与 `buildStage2ScopedAuthorityBlock` 6144 窗口裁剪/裸角色台词归一化；
   - `lintDirectorV7Script` 新增死物/未建卡说话人（`DIRECTOR_V7_INANIMATE_SPEAKER_OOC` / `DIRECTOR_V7_UNREGISTERED_SPEAKER_OOC`）、嘴角碎屑污渍（`DIRECTOR_V7_MOUTH_CRUMB_STAIN_OOC`）、单字禁用称呼边界（`DIRECTOR_V7_FORBIDDEN_PHRASE_OOC`）与悬空未出场标题主角（`DIRECTOR_V7_DANGLING_TITLE_CHARACTER`）硬拦截；
   - 通用初稿与独立终审 `FinalReview`（`src/director-plan-prompts.js`）及 45 集喜剧圣经（`src/director-plan-style-bibles.js`）同步落实：按喜剧题型分流控制底牌（明牌处境戏如单线程错频、字面卡 Bug、苦劳对比、看破反遛、AB 抄作业及 `slice_of_life` 原样保持明牌直给；唯独暗藏物品/暗箱真凶揭底戏在第 1 场执行观众视角藏底牌延迟揭晓）、极简主道具禁凑小挂件（终审 `cuts`「宁砍勿圆」）、中段反顺拐脱线转折、物理受阻必演「本能初试受阻→不信邪二次笨拙硬磕」两拍肉体递进（禁试 1 下就嘴说放弃）、惜字如金/冷面/天然呆单线程角色「去逻辑解说化」（只蹦 1–5 字结果断语或配头顶迷你动作气泡，禁替观众讲「如果/一旦…就不是…」推理句，不误伤健谈角色并避免活泼角色连续机械第三人称自称）、隐情把柄台词明拍、6 类高分喜剧落点自由匹配（仅定点拦截既无中段假希望二次破灭又只靠替人吃口小亏单句嘴硬混关的温吞软收尾，零具体食物/道具桥段锚定污染）、尾刀单点死磕禁双话题拼句、悬空标题与中段包袱泄底标题自动修正（优先锚定首场立规矩/Flag 原话或错位半句问话），并在初稿达标时优先以 `creativeEdits: []` 原样放行。
4. **15 部参考原片（360 帧）喜剧分镜与单镜提示词全题型调度 + 左侧粘贴剧本勾选开关**：
   - `src/director-plan-style-bibles.js`（`comedy-contrast-45ep` 的 `comedyStoryboardGuide` 与 `comedyShotGuide`）升级为 5 条底层机位铁律（横版平视舞台同轴 0 秒硬切、零过肩前景虚化遮挡、满屏居中无声证物特写、揭底 0 秒切占画框 75%–85% 贴脸大头 `O_O` 静帧、首尾同机位闭环）+ 6 类高频场面调度（3–5 人正面敞开群像站位、手机/平板从设备背面拍脸防小字乱码、背后灵无声入画抓包与单镜一明一暗偷窥/隔门听墙角、物理闹剧「蓄力→空景画外巨响→惨状」省帧跳切与「人走椅空」秒撤退、脑补/热血背景板 0 秒硬切秒破、按题型分流的 3 种干脆收尾），贯通 4.0 分镜设计、审阅、修订与 Seedance / Veo / MiniMax 单镜提示词；
   - 首页「从剧情开始 → 粘贴完整故事」新增 `#storySourceStyleBibleToggle` 可选勾选框（默认不勾选以保持无圣经故事的原始 digest 兼容；勾选后直接附带当前轻喜剧分镜圣经快照）。

## 6. 2026-12-23 下线旧 6 进 2 盲评链路与 V7.3 反同质化及原片留白冷收口升级

1. **彻底下线旧 6 进 2 盲评选题链路，开箱默认启用云端 DirectorV7 直出（`307011f`）**：
   - 删除普通选题链路中的「一次出 6 条候选 → 二次 LLM 盲评挑 Top 2」双调机制与关联 Prompt/契约，统一收敛为单阶段按需直出；
   - 未显式配置 `DIRECTOR_V7_BASE_URL` 且具备 `GEMINI_API_KEY` 时，默认直接启用 `DirectorV7 / qwen4-director-v7-gemini4-hybrid`（无本地/远程 V7 LoRA 地址时自动走纯云端 Gemini 4 Stage-1 + Stage-2 冷面直出，无需启动本地 `llama-server`）。
2. **V7.3 反零食母题扎堆、零锚定原片结构与无声铁证冷收口、跨系列防换皮与串角剥离**：
   - **偷吃/私藏甜点饱和熔断（`DIRECTOR_V7_TOPIC_SNACK_CLUSTER_COOLDOWN`）**：`detectSnackClusterSaturation` 检测本系列最近 6 条 `topic_history` 是否已出现 `>= 2` 条偷吃/私藏甜食零嘴选题（或同批已收录 1 条），触发时在 Prompt 注入零具体桥段锚定的 5 类日常切口导流并由 `lintDirectorV7ConceptRedlines` 硬拦截（作者 `direction` 显式点名吃喝/甜点/做饭时自动豁免）；
   - **零示例锚定的原片进阶结构与留白冷收口**：解锁与「嘴硬翻车尾刀」并列的「客观视觉铁证特写（屏幕战绩/账单归零/残骸证据）+ 1–1.5 秒静音留白 + 2–5 字平淡短问/秒挂硬切」收尾，以及「假警报解除立 Flag 后真危机降临」「惨烈开局闪回因果再二次暴击」「假转机空欢喜连环破灭」结构，全程严禁在系统提示词塞入原片具体道具/桥段示例以杜绝照抄；
   - **40 条标题避重与跨系列已出稿机制防换皮**：`src/workflow.js` 与 `src/director-v7-client.js` 将同系列标题避重窗口由 16 条扩至 40 条，并通过 `DirectorPlanLibrary.crossSeriesDraftHistory(series, { limit: 12 })` 拉取其他系列 `source='draft'` 已成稿核心机制纳入 Prompt 避重与 4-gram 机制克隆/字面卡载体漏洞硬拦截；
   - **跨系列残留 `fixedCharacter` 唯一权威剥离**：当 `#fixedCharacter` 输入框残留名称经 `isCharacterExclusiveToOtherSeries(name, series)` 证实仅在其他系列建有角色卡、本系列未建卡且作者 `authorizedText` 未显式点名跨界联动时，唯一推导为切换系列残留并剥离（`ignoredCrossSeriesFixedCharacter`），同时保留显式跨系列联动与全新未建卡客串角色；`createTopics` 补齐轮数上限设为 `Math.min(4, Math.max(3, expectedCount + 1))`。
