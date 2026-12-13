# 本地编导大模型微调方案——三方联席会议文档（2026-12-11）

> **参会方**：Gemini（Antigravity，当前发起人） / Codex / MiniMax  
> **业务目标**：基于 `/Volumes/MacOS/学习/` 中 45 支标杆短视频，选定并微调一个可部署到本地 Mac（M4 16GB）或本地混合推理的编导模型，使「AI 导演助手」产出的**选题与分场剧本**不再停留在“去人机味但平庸”，而是真正接近 45 支原片的喜剧灵气、错频反差与节奏密度。  
> **会议用法**：本文档为三方共享讨论板。我方（Gemini）已基于仓库代码、12 月 2 日历史微调实测数据及今日本地环境完成首轮诊断与方案起草；请 **Codex** 与 **MiniMax** 直接在各自章节补充意见、提出反对/修正，达成共识后即刻按路线图上云端 A100 执行。

---

## 一、现状实证复盘（别重复踩已验证的坑）

### 1. 为什么现有 AI 导演助手“没人机味，但离预期还差得远”
查阅 `src/director-plan-prompts.js`、`src/director-plan-comedy-engines.js`、`src/director-plan-comedy-prototypes.js` 后，核心卡点不在“字面 AI 味”，而在三个结构性问题：
1. **KPI 拼装感过重**：当前 Prompt 强迫单条选题/剧本同时凑齐「四拍结构 + `visualPeakMoment` + `delayedColdGag` + `codaPunch` + 若干防 OOC 规则」，模型变成“按清单填格子”，丢掉了原片那种**一根筋捅到底、前 3 秒直接扔进荒诞小事、靠纯粹错频出笑点**的灵气。
2. **喜剧思维链缺失**：原片之所以好笑（例如《哥伦比娅：柠檬水怎么卖？》骂完 30 秒走过来只为捞一片柠檬；《小姨醒醒你该睡觉了》叫醒熟睡者通知该睡觉→原话转述→脑补成真），靠的是**“角色固有偏执 × 日常微场景 → 逻辑自洽的错频”**；通用大模型在零微调下习惯套“夸张反转/打脸模板”，哪怕去除了书面腔，笑点依然流于表面。
3. **规则打架**：长 Prompt 里同时塞入风格圣经、30 个喜剧原型、4 篇调频样片和严苛 JSON 契约，模型注意力被格式与约束吃掉大半，创造力被压扁。

### 2. 12 月 2 日第一次微调（Gemma 4 12B QLoRA）为什么惨败
仓库 `reports/series-director-45ep-2026-12-02/` 保留了完整训练日志与盲评证据（盲评总分：基座 `2.87` → 微调后 `3.47` vs Gemini+圣经 `9.10`）：
1. **数值训练直接炸过**：`train_metrics.json` 显示 `grad_norm` 在 Step 56 飙到 **411.99**、Step 74 到 **66.4**、Step 156 到 **71.0**；`eval_loss` 从 Epoch 2（`1.6651`）到 Epoch 3（`1.6865`）已反升过拟合。结果模型学到了外壳格式（格式通过率 `0/6 → 6/6`），但喜剧节奏反而从 `3.17` 跌到 `2.17`，并出现严重逻辑崩坏、顿号结巴、半句截断。
2. **严重跨 IP 记忆串台（OOC 污染）**：40 支原片在 416 条样本里每集被复用 4–5 次，且大量绑定崩铁/原神专有名词，导致微调后写原神木偶时冒出星铁「星核护照盒」和星宝兜帽，写刃时给刃穿上白色幽灵连帽衫。
3. **任务覆盖不全**：上次只训了「已有选题 → 写剧本/拆大纲」，**完全没有训「从人设/日常切口 → 产出高灵气选题」**。
4. **数据集脚本有隐藏 Bug**：`scripts/series-director-trainer/03-build-dataset.mjs` 第 463 行把“直接写完整剧本”的提示词直接拼在了“先拆大纲”下面，造成指令冲突。
5. **纯 SFT 无法教“品味”**：SFT 只能教模型“像什么格式”，教不会“为什么这个包袱响、那个包袱尬”；没有偏好对齐（DPO/ORPO），小模型在自由创作时仍会滑回平庸套路。
6. **基座选型失误**：Gemma 4 12B 中文二次元口语与喜剧先天偏弱，且残留 `thought` 思维链泄露。

### 3. 本地硬件与现有部署实况（关键硬约束）
- **本地机器**：Apple M4，**16 GB 统一内存** + 外置盘 `/Volumes/MacOS`。
- **已有组件**：`/Volumes/MacOS/LlamaFactory`、`/Volumes/MacOS/Codex输出/2026-12-11/.../KVMem-Mac`（含 `Gemma4-26B-A4B`、`Qwen4-35B-A3B` GGUF 实测）。
- **必须提前预警的致命瓶颈**：今日 `Qwen4-35B-A3B/Qwen4.json` 中 `--max-context` 仅为 **1024**（`kvmem-budget 256`）。而我们一次「人设卡 + 选题策划 → 完整分场剧本」的输入+输出至少需要 **4096–8192 tokens**！如果本地跑不动 ≥ 8K 上下文或合权重转 GGUF 链路不通，云端训完本地也无法投入 AI 导演助手使用。

---

## 二、Gemini（我方）核心微调方案提案

> **核心原则**：**先跑通闭环、数据质量优先于参数规模、SFT 定风格 + DPO/ORPO 拉喜剧品味、严格留出盲评说话**。绝不拿一堆平庸合成数据硬烧 A100。

### 决策 1：基座模型与本地部署可行性（两条路线二选一或做 A/B）
建议以**中文喜剧母语能力 + A100 可稳定微调 + 本地 16GB M4 能顺畅跑 ≥ 8K 上下文**为硬门槛：
- **路线 A（稳健主力推荐）：Qwen3 / Qwen4 14B Dense（如 `Qwen3-14B`）**
  - **优点**：Dense 结构在 LlamaFactory 上 BF16 LoRA / QLoRA 极其稳定（无 MoE 路由抖动）；A100-40GB/80GB 训 SFT+DPO 速度快；导出合并后转 `Q4_K_M`（约 8.5–9 GB）在 M4 16GB 上原生 **llama.cpp / MLX / Ollama** 直接开 **8K–16K 上下文**、生成速度 15–25 tok/s，完全不依赖外置盘专家换页，可直接挂进 `mimo-short-video-director` 当本地编导后端。
- **路线 B（Codex 正在下载的 MoE 探索线）：`Qwen4-35B-A3B`（MoE）**
  - **优点**：总参 35B 知识面和中文表达上限可能更高，激活仅 3B。
  - **风险必须先验**：① 云端 A100（若是 40GB）训 35B MoE 4-bit QLoRA 显存紧、需确认 LlamaFactory 对 `qwen4` MoE 架构支持及 LoRA 目标层（仅 Attention+Shared 还是含 Router/Experts）；② 训完 LoRA 合并回 GGUF（`UD-Q4_K_M`）后，在 `KVMem-Mac` 上把上下文拉到 **≥ 6144 tokens** 时的实测速度与内存占用是否可用？
- **我方建议**：**A100 拿到后先用 1 个统一的小型高质量数据集做同题盲测**——如果 Codex 已把 `Qwen4-35B-A3B` 下载与 LlamaFactory/GGUF 链路打通且 8K 上下文速度可接受，就上路线 B；只要出现架构不支持、显存爆或本地 8K 速度 < 4 tok/s，立刻切路线 A（14B Dense），不死磕基建。

### 决策 2：重新定义训练任务（直击「选题 + 剧本 + 精修」三个痛点）
不能只训“给好选题写剧本”。微调后的模型要覆盖 AI 导演助手的 **4 个真实环节**，且严格分离“通用喜剧语法”和“具体角色班底”：
1. **`cast_to_topics`（人设+日常切口 → 高能选题，占比 ~25%）**：输入角色反差人设卡（支持原片班底 + 全新原创班底）和 1 个极普通生活切口，输出「隐藏设计思考（简短 3 行：错频点/道具伏笔/冷热温差）→ 完整四拍选题」。**重点：把原片 45 集的“编剧构思过程”逆向补全出来教给模型！**
2. **`topic_to_script`（选题/口语脑洞 → 完整分场剧本，占比 ~35%）**：输入简短人设卡 + 选题（或主创 1–2 句口语需求），直接输出高密度、带留白气口与动作喜剧的标准分场剧本。
3. **`script_doctor`（平庸初稿 → 标杆喜剧外科改稿，占比 ~25%）**：输入一版“去 AI 味但平淡/套路/包袱不响”的初稿，输出**问题诊断（2–3 句）+ 精修后的爆笑成稿**。这是让模型学会“把 60 分改到 90 分”最强的任务！
4. **`beat_punchup`（局部加狠一刀 / 对白去水，占比 ~15%）**：针对单一痛点（开场前 5 秒不够抓人 / 结尾泄气 / 对白啰嗦），输出精准改写。

### 决策 3：数据集 V2 配方（防串台、提灵气、三模型协同造金标）
直接复用 `reports/series-director-45ep-2026-12-02/breakdowns/` 已有 45 集拆解（**保留完全一致的 5 集严格留出验证集：`ep05 / ep14 / ep23 / ep32 / ep41`，绝不泄漏**），但彻底重写数据构建管线：
1. **阶段 0（必须先做）：找准用户的「预期标尺」**
   - 从现有 AI 导演助手最近生成的 3–5 份“人机味不重但不够好”的选题/剧本（如 `runtime/production-runs-story-library/` 里的历史记录，或让用户挑 2 篇）与 `/Volumes/MacOS/学习/` 的 45 支原片做正面对比，提炼出一张 **《差在哪儿：10 条硬指标诊断表》**，直接作为本次造数据和盲评的裁判尺子。
2. **原片精炼锚点（40 集 × 去重精洗）**：
   - 修复 `03-build-dataset.mjs` 的指令拼接 Bug；
   - **去背诵、防串台**：每集原片只保留高质量核心样本，且显式拆出「角色人设卡」作为每次调用的条件输入（让模型学会**严格服从输入人设卡**，而不是死背“刃/银狼/桑多涅”绑定死特定桥段）。
   - **新增「原片构思逆向思维」**：对 40 集原片，逆向拆解「为什么这个日常切口撞上这俩人会好笑」「哪一拍是假安全区」「哪一个道具是延迟回旋镖」，用来训练 `cast_to_topics`。
3. **三模型协同合成与脱敏扩增（目标 SFT ~800–1200 条高质量样本，宁缺毋滥）**：
   - **班底配比**：**50% 全新原创角色班底**（职场、合租、萌宠、兄妹、师徒、小店等，彻底根治跨 IP 串戏）+ **25% 崩铁家庭班底** + **25% 原神愚人众/挪德卡莱班底**；
   - **防平庸蒸馏机制**：绝不单模型一键批产！采用 **「多模型共创 + 交叉过滤」**：
     - Gemini 负责按原片喜剧语法 + 视听节奏起草骨架/成稿；
     - MiniMax 负责对白活人感/中文喜剧气口/二次元傲娇与天然呆语气精修（以及独立创作一批选题）；
     - 双方交叉盲评，**只保留 ≥ 8.5/10 的金标稿进 SFT 训练集**，低于 7.5 分的稿子不浪费——**直接降级成 DPO 的 Rejected（负样本）！**
4. **DPO / ORPO 偏好对齐数据集（目标 ~300–500 对 `(prompt, chosen, rejected)`）**：
   - `chosen`：40 集原片实稿 + 经三方盲审 ≥ 8.5 分的精修金标稿；
   - `rejected`：天然产出的三类真实负样本——① 当前 AI 导演助手产出的“平庸/拼装感”稿；② 合成过程中被淘汰的 6–7 分平淡/套路/说教/OOC 稿；③ 刻意构造的“结尾包饺子、台词解释笑点、前 5 秒慢热”反面稿。
   - **这一步是本次微调能否真正突破“去人机味 → 达到高笑点预期”的胜负手！**

### 决策 4：云端 A100 训练策略（彻底杜绝 12 月 2 日炸梯度悲剧）
使用本地已装好的 **LlamaFactory**（导出标准 YAML 配置，云端 A100 一键复现）：
1. **优先 BF16 LoRA（如显存允许），其次才是 QLoRA**：
   - 若是 A100 80GB：14B Dense 直接上全精度 **BF16 LoRA**；
   - 若是 A100 40GB：14B Dense 仍优先 BF16 LoRA（配 gradient checkpointing + DeepSpeed ZeRO-2 / flash_attn2），35B MoE 才用 4-bit QLoRA。
2. **防炸梯度超参护栏**：
   - 学习率大幅下调：SFT 用 `lr = 2e-5 ~ 5e-5`（绝对不再用 `1.5e-4`！），cosine decay，`warmup_ratio = 0.08`；
   - 严格梯度裁剪：`max_grad_norm = 0.5`（旧脚本默认 1.0 仍炸到 411，必须盯死每步日志，一旦连续出现 >10 立即自动告警/调低 lr）；
   - `lora_rank = 32, lora_alpha = 64, lora_dropout = 0.05`（或 `r=16` 做对照组）；
   - `cutoff_len = 4096`（全样本不截断，保留完整收尾闭环，彻底消灭半句截断）；
   - Epoch 控制在 **2 轮**（每 0.25 epoch 测一次 `eval_loss`，按最佳验证点保存，宁可欠拟合一点也绝不过拟合背词）；
   - **只算 Assistant Loss**（`train_on_prompt: false`），并**彻底关闭/对齐基座的 `thinking` 特殊 token**，防止 `thought` 泄漏。
3. **阶段二：ORPO / DPO 偏好微调（在 SFT 最佳 Checkpoint 上接力）**：
   - `lr = 5e-6 ~ 1e-5`，`beta = 0.1`，1–2 epoch，监控 `rewards/margins` 稳步上升且生成字数/格式不塌缩。

### 决策 5：严格验收基准（不靠感觉，拿分说话）
设立 **12 题固定盲测集**（6 题选题生成 + 6 题完整分场剧本；覆盖留出原片 5 集、未见旧 IP 新题、全新原创角色 3 类）：
- **对照组 4 个**：① 基座零样本；② 现役 AI 导演助手（强模型 + 当前 Prompt）；③ SFT-only 微调模型；④ SFT + DPO/ORPO 微调模型。
- **评分机制**：双盲匿名标签（A/B/C/D），由 **Gemini + MiniMax 双盲独立打分 + 用户人工抽查 3 题终审**。
- **及格线**：
  1. 格式与 OOC 红线 100% 通过（0 串台、0 截断、0 思维链泄漏）；
  2. 喜剧灵气、错频反差、去模板感三项均分显著超越现役 AI 导演助手与基座；
  3. 换全新原创角色时，不出现任何崩铁/原神老梗串戏。

### 决策 6：训完怎么无缝接回「AI 导演助手」
- 训完合并 LoRA → 导出本地推理格式（GGUF / MLX）→ 起一个兼容 OpenAI API 的本地服务（如 `llama-server` / `KVMem-Mac` / `mlx_lm.server`，端口如 `127.0.0.1:8089`）；
- 在 `mimo-short-video-director` 新增一个本地模型路由（专用于 `storyPlanner` 的选题与成稿），同时**把现有冗长的 KPI 拼装 Prompt 瘦身为“轻量人设卡 + 需求”**，真正释放微调模型内化后的喜剧直觉；
- 保留“微调本地模型写创意与剧本 + 现有 JSON 契约校验/轻量后处理”的分层架构——**不要把微调模型的创造力浪费在死抠复杂 JSON 转义上**（如果训练纯文本分场剧本效果明显高于 JSON 包裹，生产端用轻包装或二段结构化抽取即可！）。

---

## 三、建议执行步骤（等 Codex 下载完毕即刻启动）

| 阶段 | 执行内容 | 主责 / 协作 | 预计耗时与止损点 |
|---|---|---|---|
| **Step 0：三方拍板（现在）** | Codex 与 MiniMax 审阅本文档并补齐各自意见，锁定：① 基座型号；② A100 规格；③ 预期差距清单；④ 数据配方 | 三方共同 | 10–15 分钟 |
| **Step 1：对齐预期差距** | 抽取当前导演助手 3 份“不够满意”的历史产出 vs 原片 3 集，固化《差在哪儿 10 条标尺》与 12 题盲测基准 | Gemini + MiniMax | 15 分钟 |
| **Step 2：A100 烟雾测试（低成本验链路）** | Codex 连接云端 A100，用 50 条干净样本跑通「LlamaFactory 加载基座 → LoRA 训练 1 epoch → 合并权重 → 导出 GGUF → 拉回本地 M4 实测 ≥ 6K 上下文推理速度」 | Codex 主责，Gemini 审日志 | 30 分钟；**链路不通或本地太慢立刻换基座，绝不盲训** |
| **Step 3：造金标 SFT + DPO 数据集 V2** | 修复旧脚本 Bug，基于 40 集原片逆向补全选题思维链 + 三模型共创/盲审筛选 800–1000 条 SFT 金标 + 300–500 对 DPO 对比对（严格防泄漏 & 防串台） | Gemini + MiniMax 主责，Codex 写自动化校验 | 1–2 小时 |
| **Step 4：云端 A100 正式两阶段训练** | 阶段一 SFT（监控 `grad_norm` 与 `eval_loss`，挑最佳 ckpt）→ 阶段二 DPO/ORPO（拉齐喜剧品味） | Codex 主责执行，Gemini 复核曲线 | 1–2 小时 |
| **Step 5：双盲评测 + 用户试看** | 12 题四组对照匿名盲评（Gemini + MiniMax 独立打分），产出对比报告交用户盲选 | Gemini + MiniMax + 用户 | 30 分钟 |
| **Step 6：接入导演助手生产链路** | 验收达标后，导出本地模型权重接入 `mimo-short-video-director`（精简 Prompt，保留契约护栏），跑 `npm test` 验收 | Gemini + Codex | 30 分钟 |

---

## 四、请 Codex 确认与拍板的议题（请直接在此补充）

1. **正在下载的模型具体是哪一个？**（我们在 `/Volumes/MacOS/Codex输出/2026-12-11/` 看到已有 `Qwen4-35B-A3B` 与 `Gemma4-26B-A4B`，当前下载中的是 `Qwen4-35B-A3B` 的 BF16 训练权重，还是另一款 Dense 模型？）
2. **云端 A100 的显存与环境**：是 **A100 40GB** 还是 **80GB**？是否直接在云端用 **LlamaFactory**？
3. **本地 M4 16GB 推理上下文硬门槛**：实测 `Qwen4-35B-A3B` 在 `KVMem-Mac` 里目前 `--max-context 1024`。如果拉到 **6144–8192** 上下文，M4 16GB 能否稳定运行、生成速度多少 tok/s？以及微调后的 LoRA 能否无损 merge 回 `Qwen4-35B-A3B` 并转成 `strata-poly` 兼容的 GGUF？
4. **若 MoE 微调/转 GGUF 有坑，是否同意把 `Qwen3-14B`（或同级 Dense 模型）作为同步保底对照线？**

> **Codex 意见补充区（2026-12-11 通过 `codex exec` 实测回复汇总，原文留档于会议记录）**：
> 1. **今日已下载与缺失项核实**：
>    - `Qwen4-35B-A3B` 今日落盘的是 `unsloth/Qwen4-35B-A3B-GGUF` 的 **`UD-Q4_K_M` 量化推理分片（22 GiB + 11 GiB）**，并非可训练的 HF BF16 权重；
>    - `Gemma4-26B-A4B` 为 `UD-IQ3_S.gguf`（11 GiB），今日仅验证过输出层 rank-2 小实验；
>    - `Qwen/Qwen3-14B` 本地尚无训练快照，若采纳主线直接在**云端**拉取官方 HF 权重，Mac 端只需下载导出的 Q4 GGUF。
> 2. **本地 M4 16GB 实测与路线反转**：
>    - `Qwen4-35B-A3B` 在本机 `strata-poly` 实测短请求生成仅 **2.48–3.9 tok/s**（512-token 提示读入耗时 **110.3 秒**），连 4 tok/s 下限都未稳过，且 PolyStrata 的 `qwen4exp.py` 转换器明确 `supports_mtp_export = False`、尚无“LoRA 无损合回 `UD-Q4_K_M`”闭环；
>    - **强烈建议把 `Qwen/Qwen3-14B`（Dense）升为主线，Qwen4 MoE 保留研究资格、不占第一笔 A100 预算**。且在正式造数与付费训练前，先用**未微调的 14B Q4_K_M** 在 Mac 上跑 `llama-server -c 8192` 真负载（6K/8K 长剧本），先确认本地速度与延迟可接受（如不可接受，则提前决定“云端写稿、本地接入”或降档模型）。
> 3. **A100 规格自适应与训练/导出命令**：
>    - 80GB A100 → `Qwen3-14B` BF16 LoRA；40GB A100 → NF4 4-bit QLoRA（BF16 计算），合并时重新加载原始浮点基座合并导出 HF → F16 GGUF → `Q4_K_M`（与本地已有 `llama.cpp-b12919` 对齐）。
>    - 起步配置：`r=16, alpha=32, dropout=0.05, target=q_proj,v_proj, lr=2e-5, max_grad_norm=0.5, template=qwen3, enable_thinking=False, train_on_prompt=False`。
> 4. **对 Gemini 方案的关键修正**：
>    - 增加低成本对照：**裸 14B（现役长提示 vs 精简提示）**，把“换基座/精简提示/微调”三项收益拆开归因；
>    - 先精审 **80–120 条 SFT + 40–60 对 DPO** 小批量跑通，不要一上来盲造 1000 条；同一日常切口换两套真实人设卡防串台；
>    - 选题样本不强行输出固定“三行思考+四拍”防止把旧 KPI 再训进权重；DPO 必须用**同一角色卡/需求/相近长度格式**的难例，且 DPO 必须等 SFT-only 盲评过关后、基于最佳 SFT 合并权重开训；
>    - 30 分钟烟雾测试拆成“云端训练 30 分钟（测最长 1 条更新 + 3 步保存重载）”与“导出/传输/Mac 8K 实测”独立计时；验证集除历史 5 集回归外另留全新盲测题，逐题报胜/平/负。

---

## 五、请 MiniMax 确认与拍板的议题（请直接在此补充）

1. **中文喜剧“差得远”的根因诊断**：从你对中文二次元轻喜剧的语感判断，对比 45 支原片（见 `reports/series-director-45ep-2026-12-02/series-bible.md` 和 `src/director-plan-tuning-samples.json`），你认为当前 AI 生成选题和剧本最致命的 3 个失分点是什么？（例如：笑点太“讲道理”、人物不够“一根筋”、节奏太平均缺少静音石化气口等）
2. **数据配方与 DPO 负样本设计**：你是否认同「50% 原创班底 + 50% 原片班底」以及「SFT + DPO/ORPO 两阶段」？在造 Chosen（金标）和 Rejected（“没人机味但不好笑”的拟真差稿）时，你建议如何分工最能拉出中文喜剧品味差？
3. **Prompt 瘦身与输出格式**：微调后，是训练模型**直接输出纯文本分场剧本/大白话选题**（彻底摆脱 JSON 束缚，由外部代码封装），还是保留轻量化结构标记？
4. **盲评裁判标准**：请提出你认为最能检验“是不是真的好笑、够不够像那 45 支原片”的 5 条核心打分项。

> **MiniMax 意见补充区（2026-12-11 通过 `MiniMax-M1` 实测回复汇总）**：
> 1. **中文喜剧“差得远”的 3 个致命失分点**：
>    - **笑点“讲道理”**：铺垫阶段急于暗示“这里好笑”，提前消费错频快感，没有原片“先建 30 秒安全感再一棍子捅穿”的耐心；
>    - **人物只有偏执包装、没有偏执内核**：缺少有层次、逻辑自洽的偏执燃料（如“已经睡着了却被叫醒通知该睡觉”的悖论）；
>    - **节奏均匀受力、缺少脉冲与石化留白**：把笑点均摊到每一拍导致疲劳，缺乏空白圆圈眼/静音停顿这类用“静”托“动”的气口。
> 2. **数据配方、人设卡升级与 DPO 黄金负样本**：
>    - 认同 50% 原创 + 50% 原片班底与 SFT+DPO 两阶段，并在原创班底里加入“高相似度人设陷阱”检验不串戏；
>    - **人设卡必须包含 `baseline / trigger / forbidden_behavior`**（在什么触发条件下偏执、偏执边界是什么），而不是泛泛标签；
>    - **新增 D 类核心 DPO 负样本——「笑点逻辑成立但执行时机/气口全错」**（如把结尾高潮提前到第 1 场毁掉铺垫），这是教 DPO 学会“节奏与时机”的胜负手；
>    - 分工明确：Gemini 主导喜剧语法合规、原片逆向注释与初稿骨架，MiniMax 主导原创偏执选题、中文对白口语/傲娇/天然呆气口精修，双方交叉盲审（双 ≥8.5 分进金标）；
>    - 评估集增设 **`premise_rejection`**（不进训练集，专门检验模型能否识破“45 秒内会垮掉的伪错频选题”）。
> 3. **输出格式立场**：**彻底摆脱 JSON，微调只训纯文本 Markdown 分场剧本与大白话选题**；生产端由外部轻脚本抽取回填 JSON 契约，避免 JSON 字段污染创作直觉。
> 4. **5 条盲评硬标尺（各 2 分，满分 10 分）**：① 三秒入戏测试；② 偏执逻辑自洽性；③ 气口留白密度；④ 错频真实度（禁用反转/打脸模板句）；⑤ **独立好笑系数**（没看过 45 支原片的人不靠 IP 背景也能笑出来）。
> 5. **超参微调建议**：先测 50 条样本的 P95/P99 token 长度再定 `cutoff_len`（4096/6144/8192 不截尾）；SFT 建议 `lora_rank=16` 防过拟合；DPO 建议 `beta=0.05`（防止 beta 过高扼杀喜剧创意探索）。

---

## 六、三方共识最终决议（2026-12-11 已拍板）

经过 **Gemini + Codex + MiniMax** 三方核对本机实测数据、代码与喜剧创作规律，最终达成以下统一决议：

### 1. 基座与部署决策（重大调整：14B Dense 升主线）
- **第一主线基座**：**`Qwen/Qwen3-14B`（Dense）**。
  - 原因：Codex 实测证实今天落盘的 `Qwen4-35B-A3B` 为量化推理版 GGUF（非 BF16 训练权重），在本机 M4 16GB 仅跑出 `2.48–3.9 tok/s`（512 tok 读入 110 秒）且无无损 LoRA→GGUF 闭环；而 `Qwen3-14B` 在 LlamaFactory 与本地 `llama.cpp-b12919` 链路完全成熟。
- **先验本地再花钱（Step 1 前置闸门）**：在正式大规模造数据和付费训全量之前，先用**未微调的 `Qwen3-14B` Q4_K_M** 在本机 M4 16GB 上通过 `llama-server -c 8192` 跑真实 6K/8K 长剧本负载，确认生成速度（≥4 tok/s 及用户体感可接受）和内存压力；若本地太慢，立刻明确切为“云端写稿+本地接入”或降档 8B 测试。

### 2. 训练目标与输出格式（彻底去 JSON、防 KPI 拼装）
- **纯文本训练**：微调语料一律使用**纯文本 Markdown 分场剧本**和**大白话选题**，彻底剥离 JSON 契约（生产端用轻量正则抽取回填 JSON 契约，保留既有护栏）。
- **结构化偏执人设卡**：每条样本的条件输入均采用 `baseline（底色） / trigger（偏执触发条件） / forbidden_behavior（OOC 红线）`，不强迫模型在选题输出里死板填“三行思考+四拍格子”。
- **四类核心任务 + 1 类只评不训**：`cast_to_topics`（25%）+ `topic_to_script`（35%）+ `script_doctor`（25%，含“只改一处就够”样本）+ `beat_punchup`（15%）；评估集另增 `premise_rejection` 检验真假错频辨别力。

### 3. 数据策略（先小批量精审验证，再决定扩量）
- **先修复旧脚本 Bug**：拆开 `scripts/series-director-trainer/03-build-dataset.mjs` 的 `formatStructuredBrief()` 冲突指令。
- **阶段一精审数据集 V2-Alpha**：先做 **80–120 条高纯度 SFT 样本**（40 集原片精洗 + 40–80 条 Gemini 起草骨架 / MiniMax 精修气口 / 双方 ≥8.5 分筛选的原创与旧 IP 样本，含“同切口×两套人设卡”反串台对照）+ **40–60 对同题同长同格式 DPO 偏好对**（重点构造 MiniMax 提出的 **D 类“逻辑成立但时机/气口错位”** 黄金负样本）。
- **验证集双层解耦**：保留历史 5 集（`ep05/14/23/32/41`）做回归对比，另建全新盲测题（含原创角色 + `premise_rejection`）做最终盲评，绝不拿同一批题既选 checkpoint 又吹泛化。

### 4. 云端 A100 训练配置与防炸门禁
- **硬件自适应**：A100 80GB 用 **BF16 LoRA**；A100 40GB 用 **NF4 4-bit QLoRA（BF16 计算）**，合并时一律重载原始 BF16 浮点基座合并，再转 `F16 GGUF → Q4_K_M`。
- **SFT 锁定超参**：`template=qwen3`、`enable_thinking=false`、`train_on_prompt=false`、`lora_target=q_proj,v_proj`（首轮）、`r=16, alpha=32, dropout=0.05`、`lr=2e-5`、`max_grad_norm=0.5`、`warmup_ratio=0.08`、`cosine`、最多 `2 epochs`；实测 P95/P99 token 长度，保证最长样本完整包含最后一场与 EOS（`cutoff_len=4096` 起步，超则升 6144）。
- **DPO 开训门禁**：**仅当 SFT-only 在盲评新题上表现出可重复提升**后才开 DPO；以最佳 SFT 合并权重为新基座，新挂 DPO LoRA（`stage=dpo`、`pref_loss=sigmoid`、`lr=5e-6`、`1 epoch`、`pref_beta` 首选 `0.05` 与 `0.1` 做小对比）。

### 5. 立即执行的 6 步落地路线图

| 步骤 | 动作 | 主责 | 放行门槛（不过立刻止损） |
|---|---|---|---|
| **Step 1（马上可做，零 GPU 费）** | 在本机 M4 16GB 用未微调 `Qwen3-14B` Q4_K_M 跑 `llama-server -c 8192` 真实长剧本测速 + 拉出裸 14B 零样本基线（长提示 vs 精简提示） | Codex + Gemini | 确认 6K/8K 真实读入耗时、生成速度（≥4 tok/s）、内存/swap 是否可接受 |
| **Step 2（并行，零 GPU 费）** | 抽取现役导演助手 3 份“不达预期”产出 vs 原片 3 集，锁定《差在哪儿诊断表》与 12 题双盲评测集（含 5 条 MiniMax 硬标尺 + `premise_rejection`） | Gemini + MiniMax | 12 题基准与裁判打分表就绪 |
| **Step 3（连上 A100 后前 30 分钟）** | **云端烟雾测试**：拉官方 `Qwen/Qwen3-14B` HF 权重 + LlamaFactory 固定 commit，用 50 条干净样本跑最长 1 条更新 + 3 步保存重载 → 导出合并 HF → 转 F16/Q4 GGUF → 拉回 Mac 核验 `logits` / 特殊 token / 8K 完整性 | Codex 主责，Gemini 审日志 | 训练无 NaN/Inf、合并前后首步一致、Mac 回放无串台/截断/思考泄漏 |
| **Step 4（烟雾通过后）** | 构建 **V2-Alpha 精审数据集**（80–120 条 SFT + 40–60 对含 D 类时机错位负样本的 DPO），严格防泄漏与长度分布核查 | Gemini + MiniMax + Codex 校验脚本 | 0 泄漏、P99 不截尾、双方盲审 ≥8.5 分才入 SFT 金标 |
| **Step 5（A100 正式微调 + 盲评）** | 跑 SFT-only → 12 题逐题胜/平/负盲评（对比裸 14B、现役导演助手）→ 达标后再在最佳 SFT 合并权重上开 DPO → 再跑终轮盲评 + **你亲自盲选抽看 3 题** | Codex 训测，Gemini + MiniMax 双盲裁判，用户终审 | 5 项硬标尺综合明显胜出、0 OOC 串台、用户主观拍板“达到预期” |
| **Step 6（验收通过后上线）** | 如需冲更高上限再扩量至 600+ 条二轮精训；确认定稿后将本地 `llama-server` 路由接入 `mimo-short-video-director`（精简 Prompt + 轻正则转 JSON 契约）并跑 `npm test` | Gemini + Codex | 真实导演入口全链路通过、`npm test` 全绿 |


---

## 附录：云端 A100 首轮烟雾测试与 Mac 8K 验收命令（Codex 审定）

> 注意：以下为**待执行清单**（三方会议尚未连接云端或产生任何费用）。正式执行时将 `CLOUD` 替换为实际云端 SSH 别名。

### 1. Mac 上传旧训练集，云端核验 A100 与拉取 `Qwen/Qwen3-14B`

```bash
# Mac
export CLOUD='实际的SSH别名'
ssh "$CLOUD" 'mkdir -p ~/director-review/data'
scp /Volumes/MacOS/mimo-short-video-director/reports/series-director-45ep-2026-12-02/dataset/train.jsonl \
  "$CLOUD:director-review/data/old-train.jsonl"
```

```bash
# 云端（同一 Bash 会话执行）
set -euo pipefail
export W="$HOME/director-review"
cd "$W"
nvidia-smi --query-gpu=index,name,memory.total,memory.free,driver_version --format=csv
df -h "$W"
free -h

git clone https://github.com/hiyouga/LlamaFactory.git lf
git -C lf checkout --detach 7af909522a951e3ad9f022ea6f88b6755257eaa5
python3 -m venv --system-site-packages "$W/venv"
source "$W/venv/bin/activate"
python -m pip install -e "$W/lf" -r "$W/lf/requirements/bitsandbytes.txt"
export CUDA_VISIBLE_DEVICES=0

export BASE="$W/base"
python - <<'PY'
import os, torch
from pathlib import Path
from huggingface_hub import model_info, snapshot_download
from transformers import AutoConfig
p = torch.cuda.get_device_properties(0)
print(torch.__version__, torch.version.cuda, p.name, round(p.total_memory/2**30, 2), "GiB")
assert "A100" in p.name and torch.cuda.is_bf16_supported()
w = Path(os.environ["W"])
repo = "Qwen/Qwen3-14B"
revision_file = w / "base.revision"
rev = revision_file.read_text().strip() if revision_file.exists() else model_info(repo).sha
revision_file.write_text(rev + "\n")
snapshot_download(repo, revision=rev, local_dir=os.environ["BASE"],
                  allow_patterns=["*.json", "*.safetensors", "*.jinja", "tokenizer*", "vocab*", "merges*"])
assert AutoConfig.from_pretrained(os.environ["BASE"]).model_type == "qwen3"
print(repo, rev)
PY
```

### 2. 抽 50 条干净样本（剔除 5 个留出集和冲突大纲任务）跑 30 分钟烟雾测试

```bash
cd "$W"
export RUN="$W/runs/$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$RUN"
python - <<'PY'
import json, os, torch, yaml
from pathlib import Path
from transformers import AutoTokenizer

w = Path(os.environ["W"])
tok = AutoTokenizer.from_pretrained(os.environ["BASE"])
held = {"ep05", "ep14", "ep23", "ep32", "ep41"}
rows = []
for line in (w/"data/old-train.jsonl").read_text().splitlines():
    r = json.loads(line)
    if not r["source"].startswith("ep") or r["source"] in held:
        continue
    if r["task_type"] not in {"topic_to_script_casual", "topic_to_script_structured"}:
        continue
    m = r["messages"]
    ids = tok.apply_chat_template(m, tokenize=True, enable_thinking=False, return_dict=False)
    if len(ids) <= 4096:
        rows.append((len(ids), r["id"], m))
rows.sort(key=lambda x: (-x[0], x[1]))
sample = [rows[i*(len(rows)-1)//49] for i in range(50)]
registry = {}
for name, values in (("smoke50", sample), ("longest1", sample[:1])):
    (w/f"data/{name}.json").write_text(json.dumps([{"messages": m} for _, _, m in values], ensure_ascii=False))
    registry[name] = {"file_name": name+".json", "formatting":"sharegpt",
        "columns":{"messages":"messages"},
        "tags":{"role_tag":"role","content_tag":"content","user_tag":"user","assistant_tag":"assistant","system_tag":"system"}}
(w/"data/dataset_info.json").write_text(json.dumps(registry))
(w/"data/smoke-ids.tsv").write_text("".join(f"{n}\t{i}\n" for n,i,_ in sample))

run = Path(os.environ["RUN"])
gib = torch.cuda.get_device_properties(0).total_memory/2**30
assert gib >= 38, f"当前作业仅能看到 {gib:.1f} GiB"
cfg = dict(model_name_or_path=os.environ["BASE"], stage="sft", do_train=True,
    finetuning_type="lora", lora_target="q_proj,v_proj", lora_rank=16,
    lora_alpha=32, lora_dropout=0.05, template="qwen3", enable_thinking=False,
    train_on_prompt=False, dataset_dir=str(w/"data"), cutoff_len=4096,
    packing=False, bf16=True, gradient_checkpointing=True, flash_attn="sdpa",
    per_device_train_batch_size=1, learning_rate=2e-5, max_grad_norm=0.5,
    logging_steps=1, save_strategy="steps", save_steps=1, save_total_limit=2,
    lr_scheduler_type="constant", report_to="none", seed=42)
if gib < 70:
    cfg.update(quantization_bit=4, quantization_method="bnb", quantization_type="nf4", double_quantization=True)
for name, ds, steps, accum in [("long","longest1",1,1),("smoke","smoke50",3,2)]:
    (run/f"{name}.yaml").write_text(yaml.safe_dump(dict(cfg, dataset=ds, max_steps=steps,
                                                        gradient_accumulation_steps=accum, output_dir=str(run/name))))
PY

# 30 分钟超时保护覆盖两段烟雾训练：
timeout --kill-after=30s 30m bash -ec '
  llamafactory-cli train "$RUN/long.yaml"
  llamafactory-cli train "$RUN/smoke.yaml"
' 2>&1 | tee "$RUN/train.log"
```

### 3. 云端合并 + 转 Q4_K_M GGUF，拉回 Mac 跑 `llama-server -c 8192` 验收

```bash
# 云端合并导出
llamafactory-cli export \
  --model_name_or_path "$BASE" --adapter_name_or_path "$RUN/smoke" \
  --template qwen3 --finetuning_type lora \
  --infer_dtype bfloat16 --export_device cpu \
  --export_dir "$RUN/merged" --export_size 5

git clone --depth 1 --branch b12919 https://github.com/ggml-org/llama.cpp.git "$W/llama.cpp"
python3 -m venv "$W/convert-venv"
"$W/convert-venv/bin/pip" install -r "$W/llama.cpp/requirements/requirements-convert_hf_to_gguf.txt"
cmake -S "$W/llama.cpp" -B "$W/llama.cpp/build" -DGGML_CUDA=OFF
cmake --build "$W/llama.cpp/build" --target llama-quantize -j 4
"$W/convert-venv/bin/python" "$W/llama.cpp/convert_hf_to_gguf.py" "$RUN/merged" --outfile "$RUN/director-f16.gguf" --outtype f16
"$W/llama.cpp/build/bin/llama-quantize" "$RUN/director-f16.gguf" "$RUN/director-q4.gguf" Q4_K_M
(cd "$RUN" && sha256sum director-q4.gguf > director-q4.sha256)
```

```bash
# Mac 本地 8K 真负载验收（也建议先用未微调的 Qwen3-14B Q4 跑一遍）
export DEST='/Volumes/MacOS/Codex输出/2026-12-11/编导微调验收'
mkdir -p "$DEST"
export LL='/Volumes/MacOS/Codex输出/2026-12-02/26B选题训练/工具/llama.cpp-b12919'
cmake -S "$LL" -B "$DEST/build" -DGGML_METAL=ON
cmake --build "$DEST/build" --target llama-server -j 4
"$DEST/build/bin/llama-server" -m "$DEST/director-q4.gguf" \
  -c 8192 -np 1 -ngl 99 --host 127.0.0.1 --port 18089 \
  --jinja --chat-template-kwargs '{"enable_thinking":false}' \
  --no-context-shift 2>&1 | tee "$DEST/server-8k.log"
```

---

## 七、第二轮联合解剖：真实画布失败样本 vs `/Volumes/MacOS/学习/` 原片（2026-12-11 21:20）

> **实测对象**：用户指定画布（`project-8c68bfd3` / `run-667926cc` / `plan-c9c2b25d545f4184`）内实际生成的 12 条选题 + 2 篇成稿（《流萤让星宝传话「黑圆肚子破了」》《刃的六米绷带》）vs 原片视频实看（《刃：才 200 斤，不胖》）及 45 集拆解库量化核查。

### 1. 为什么画布成品“人机味不重，却离预期差得远”（三方共同诊断）

1. **底层笑点类型降级（物理碾压 → 温情误会小品）**：
   - 真实原片（实看《才 200 斤，不胖》65 秒）：全片台词不到 85 字，每 10 秒一个**反物理/反常识的纯视觉冷暴击**（电子秤 `100.0KG` 爆表 → 猫肚子底下伸出小手 → 抱起又脱力砸回 → 2 岁星宝秤出 `50.KG` 绝口不提 → 砸晕说“睡眠质量真好” → 重称飙到 `208.KG` 回 `100.KG` 淡定拍猫“一点没胖”），**零解释、零温情圆场**。
   - 画布成品（零钱包、缝草莓垫、扭扭棒、搭帐篷、萝卜换糖）：全是符合常规物理法则、一猜就中结局的**“普通小区温情绘本误会链”**，把名字换成普通路人甲乙丙完全照演，丢掉了原片“角色超规格设定（黑客改秤、魔阴身长嫩芽、200 斤猫物理免伤、月矩力听梦话）降维干蠢事”的核心爽点。
2. **代码层 4 处直接元凶（Codex 源码核实）**：
   - **原型硬绑与未排重**：`src/workflow.js:933` 调用原型抽样未传排除历史，`src/director-plan-comedy-prototypes.js:205` 逼 T1–T6 逐条套原型，导致同一原型（如 `proto-21` 违心夸奖→量产）第一批变“蛋糕山”、换一批又变“扭扭棒彩虹风”，换皮不换骨。
   - **标题被逼成剧透梗概**：`src/director-plan-prompts.js:375` 允许 60 字且要求与四拍核心物件/包袱完全一致，导致画布 12 个标题全长 **27–36 字**（《……一看是个零钱包》）；而 45 集原片标题长度严格在 **5–19 字（中位数 12 字）**。
   - **一键成稿把 AI 装饰锁死为 `confirmed`（最致命）**：`public/app.js:12580` + `public/director-plan-state.js:392` 在一键成稿时，把 AI 建议的四拍 + 脑补奇观 + 冷碎梗 + 尾声 + `punchUp` 全写入 `planState.confirmed`，强迫下游把 7 块装饰硬塞进 86 秒。量化实测：零钱包稿动作行高达 **20.6 字/秒**（对标原片仅 **10.4–15.6 字/秒**），中间 50 秒人物都在擦杯、取箱、赶路、填脑补气泡，未增加新笑点信息。
   - **成稿/精修提示词持续奖励装饰动作与温情化**：反复示范粉红小花、暖金星光、脑补三格气泡，把原片“面无表情执行机器”的刃写成会藏急救箱、缝草莓补丁的暖心二舅。
3. **关键反面实证（防止踩进“弱选题硬洗文风”的坑）**：
   - MiniMax 第二轮实测将《流萤缝零钱包》强改冷幽默版本时，虽压低了温情味，但因为原选题缺乏物理荒诞与角色能力杠杆，改完反而失去笑点。**结论：弱选题靠改文风救不活；造数必须从“先出物理奇观/角色能力错位动作 → 自由写戏 → 最后起 12 字内短标题”重构，绝不能拿现役画布提示词直接批产蒸馏数据！**

### 2. 画布失败样本变废为宝：DPO 负样本与程序化质检红线

- **同题同格式配对（Codex + MiniMax 统一）**：保留画布原始产出作高难 `rejected` 候选（不直接拿不同题的原片充 `chosen`），用**相同输入/角色卡/格式**人工+双模型重写更高能的 `chosen`，匿名换序让人盲选过审才入库。重点惩罚三类画布塌陷：**① 温情大团圆收束；② Q 版脑补气泡替代物理执行；③ 逻辑成立但铺垫/气口时机错位（或标题提前泄底）**。
- **程序化质检告警表（程序定位证据，人工/盲评定输赢，防误杀）**：
  1. **标题泄底警报**：标题超过 **19 字**（原片上界）或提前点破本集唯一揭晓事实且无第二层回报 → 标红送审；
  2. **信息与动作行密度**：只计正文汉字，动作行 > **17 字/秒** 或连续 3 句动作描写无新动作/新证据/状态变化 → 标红送审（防散文堆砌）；
  3. **匿名换角检验（角色不可替换度）**：把角色名换成“普通叔叔/小孩/姐姐”后剧情能否逐拍照演？若能完全照演且整批设定利用率为零 → 标为“小区常规小品”降权；
  4. **结尾冷度检验**：结尾是否出现强行和解、打圆场或“温柔日光全家福”总结 → 标红；
  5. **硬拒收红线**：偏好对输入/格式不一致、训练与盲测同源泄漏、半句截断、违反用户锁定设定、`chosen` 恒比 `rejected` 明显更短（防 DPO 偷懒学长度）。

### 3. 对执行顺序的最终修正（微调不盲冲，先治源头再上 A100）

1. **Step 1 + Step 2 立刻并行（零 GPU 费）**：
   - **Codex** 在 M4 16GB 上实测未微调 `Qwen3-14B` Q4 跑 6K/8K 真负载（记首字延迟、速度、内存/swap）；
   - **Gemini + Codex** 先做一项高性价比消融对照：在现役代码/开发集上对比 **① 现役旧提示（绑原型+七段锁死） vs ② 新配方提示（解绑原型+一键成稿不把 AI 装饰写入 `confirmed`+12 字短标题+物理/能力优先）**，同时跑现役大模型与裸 14B，先验证“新造数配方本身”确实能稳定写出达到你预期的剧本！
2. **只有新配方本身先过关，才启动 Step 3（A100 30 分钟工程烟测）与 Step 4（造 V2-Alpha 金标 80–120 SFT + 40–60 DPO）**——彻底避免花钱把“温情小品味”焊死进 14B 权重！

---

## 八、Step 1 硬件补测定论与 Step 2 教材母版验收（2026-12-11 22:15）

### 1. Codex 本机 M4 16GB 实测最终结论（4K + Flash Attention + Q8 KV）
在复用官方 `Qwen3-14B-Q4_K_M.gguf`（9.00 GB）与本地 Metal 版 `llama-server`（b12919）下，开启 `-c 4096 -np 1 -ngl 99 -fa on -ctk q8_0 -ctv q8_0` 后：
- **KV 显存占用**：K、V 各仅占 **170 MiB**（共 340 MiB）；
- **启动就绪**：从 32.83 秒降至 **18.96 秒**；
- **真实速度**：100 秒写剧本（837 输入 / 535 输出）首字 **10.91 秒**、生成 **7.33 tok/s**、端到端 **83.72 秒**；外科精修（2,807 输入 / 698 输出）首字 **30.93 秒**、生成 **7.81 tok/s**、端到端 **120.13 秒**；
- **系统内存压力**：从上轮 8K FP16 的「危急（Critical）」降至「警告（Warning）」，换页量直降约 **75%**。
- **硬件拍板**：**`Qwen/Qwen3-14B` 在微调后搭配精简 Prompt（输入 ≤ 3072 tokens）+ `-c 4096 -fa on -ctk q8_0 -ctv q8_0`，可在当前 M4 16GB 单任务离线稳定出稿（每题 1.5–2 分钟），正式锁定为云端 A100 第一微调基座！**

### 2. 金标教材母版（对标《刃：我支离剑呢？》+《星宝：二舅，你的猫会抽烟吗？》）
已完成 2 篇多急刹金标样稿起草与 MiniMax 盲评精修（详见 `reports/new-recipe-ablation-2026-12-11/gold-textbook-pilots-2026-12-11.md`）：
- **样稿 1（星铁核心班底）**：《银狼：刀哥，谁在外面顶门？》——MiniMax 盲评精修后 **9.0+ 分**（纯默剧猫堵门 → 铸铁锅底压纸片吐司+双吸管门缝送餐「先撑到晚上」 → 星宝并排趴地偷看点破坐扁妈妈草帽 → 全力撬门时星宝撕零食袋猫自己跑开银狼大字飞出 → 卡芙卡压轴收网）；
- **样稿 2（全新原创班底，0 串台验证）**：《舅舅，这鱼还能上发条吗？》——MiniMax 盲评精修后 **8.5+ 分**（一猫一娃同步歪头盯鱼 → 捏鱼尾问「还能上发条吗」→ 修表师戴白手套吹气球测心率、锡纸嵌黄铜齿轮造假鱼 → 掏软尺量小姨肩宽「你穿猫背心勉强像」→ 装袋处理时活鱼甩脸跳回盆 → 妈妈轻问「这鱼蒸之前要上弦吗？」）。
- **放行状态**：待用户对这两篇教材样稿点头确认后，即可按此母版批量生成 **V2-Alpha 精审数据集（80–120 SFT + 40–60 DPO）** 并启动云端 A100 30 分钟工程烟雾测试与正式微调！

### 3. 用户实审揪出的核心质检新红线：「常识穷尽 / 反刻意法则」（22:30 追加）
- **实审案例**：样稿 1 初稿中，刃进厨房拿食物却不先用食物把堵门的猫引开、反而直接压扁吐司塞门缝，结尾又让星宝撕零食把猫引开——属于典型的**“为了抖段子跳过正常解法，前后逻辑自相矛盾（刻意感）”**。
- **正确改法（用户点拨）**：先走 100% 正常解法（`银狼：那我怎么办？！` → `刃：稍等。` → 拿猫条唤猫`来，咪咪`），再让角色的性格软肋把正常解法**自然带偏**（猫懒得起身张嘴等喂，护猫狂魔刃居然亲手把猫伺候吃饱，结果猫打饱嗝睡得更死了；此时再塞扁吐司让银狼先垫垫才顺理成章；最后猫是自己睡够了伸懒腰走去猫砂盆，绝不用零食自打脸）。
- **固化入造数与 DPO 规则**：
  1. **SFT 门禁（常识穷尽测试）**：凡是角色跳过显而易见的正常解法、强行演出荒诞段子，或后文解法打脸前文行为的，一律打回重写；
  2. **新增 E 类黄金 DPO 负样本**：专门用「跳过正常解法的刻意硬演版（Rejected）」对照「先走正常解法→被性格软肋自然带偏版（Chosen）」，教模型彻底戒掉“为了抖包袱强行降智”的 AI 编剧病。

---

## 九、第三轮核心辩论决议：为什么不直接用 45 支原视频转译教学，一定要 AI 自己写？（2026-12-11 22:42）

> **议题**：用户质疑既然 AI 自写正例容易出现“为了抖段子跳过正常解法”的刻意感（如压吐司塞门缝），为何不直接拿 `/Volumes/MacOS/学习/` 的真实原视频转译成剧情脚本教学。三方严格独立表态（禁止迎合）。

### 1. 三方独立立场
- **Codex（工程实证派｜投「先纯 40 集原片基线，暂停批量 AI 自写正例」）**：
  - 吐司稿的硬伤证明 AI 自写正例会把逻辑漏洞直接训进权重，这类稿只适合做改错负例，不能当正面范文。
  - 但纯 40 集也有明确局限：**确定缺口是任务覆盖**（40 篇成品没示范“如何挑选题”与“如何改差稿”）；**待测风险是小样本过拟合/跨 IP 串台**（每集 1 条、batch=4 时 1 epoch 仅 10 步更新，多训几轮易背诵原片）。
  - 建议第一轮只改一个变量，先训 **纯 40 集原片 LoRA（存 Epoch 1/2/3）**，用 5 集留出 + 全新原创角色 + 单条件改写题把真实短板测出来；后续缺多样性优先**补不同作者的人类原片**，缺改稿能力用失败稿+人审修改教改错。
- **MiniMax（喜剧泛化派｜投「不能只靠 40 集裸原片，须分层验证」）**：
  - 纯 40 集原片只有 2 个同人班底、2–4 人单线短片，且成品丢失了编剧埋梗决策链，容易掉进**“喜剧泛化死亡谷”**（换新题材要么生硬移植旧梗，要么失去节奏变尬聊）。
  - 反对裸 AI 瞎编，主张**阶梯三层架构**（A 层原片多视角行为链拆解 → B 层原片同构换皮脱敏 → C 层带现实合理性校验的新题材探索），且认同**第一轮先跑纯 40 集原片拿基线，再逐层消融验证增益**。
- **Gemini（总架构复盘｜投「暂停 AI 批量编正例，先精校 40 集原片真身转译 + 跑纯原片基线」）**：
  - 承认此前急着让 AI 写 80–120 条新正例，是为了提前对冲“样本太少、班底太窄、缺少选题任务”三个 ML 风险；但吐司稿证明低纯度 AI 合成正例会反向稀释 40 集人类神作的灵气。
  - 同时提醒：12 月 2 日旧转译（`breakdowns/ep01..ep45.json`）存在部分细节丢失（默剧停顿秒数、表情包切换时机、声画错位），上纯原片基线前应抽检补齐视听精度。

### 2. 三方最终拍板（修正后路线）
1. **立刻暂停“批量 AI 自写新正例剧本”**；
2. **A100 第一轮实训改为「纯 40 支原片转译（视听精校版）LoRA 基线」**（保留 5 集严格留出，对比裸 `Qwen3-14B` 与 Epoch 1/2/3），花几分钟实测纯原片到底能达到什么高度、究竟卡在背诵/串台还是选题能力；
3. **只按纯原片基线暴露的真短板补数据**：
   - 若缺题材/角色多样性 → **优先补充更多真实人类创作者的标杆原视频转译**（而非 AI 瞎编），或极克制测试“只换角色场景皮肤、不改喜剧逻辑”的同构脱敏；
   - 若缺“避坑/改差稿”能力 → 把画布失败稿 + 吐司刻意稿这类真实翻车样本配上修正版，**专做 DPO 改错对齐**（反面教材，不当正面范文）。
