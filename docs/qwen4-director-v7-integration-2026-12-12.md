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
