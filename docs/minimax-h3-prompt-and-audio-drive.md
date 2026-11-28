# MiniMax H3 / 本地 H3 提示词规范融合与对白去电音工作流

## 1. 融合提示词规范

当单镜视频目标供应商为 `MiniMax`（`MiniMax-H3`）或 `LocalH3`（ComfyUI 本地量化 H3）时，`src/storyboard-prompts.js` 的 `shotPrompt()` 自动启用 `miniMaxH3ShotPrompt()`，融合了以下两套标准：

1. **GitHub 官方 `MiniMax-AI/MiniMax-H3` (`skills/h3-prompt-writing`: `SKILL.md` / `base-en.txt` / `ref-en.txt`)**
   - 严格三段英文多模态结构：`integrated_multimodal_description` → `overall_soundscape` → `non_diegetic_music`。
   - `[Shot 1]` 无时间戳，后续切镜按递增时间码 `[Shot N] At MM:SS.mmm, the camera cuts to...` 编排。
   - 官方运镜短语语法（自然嵌入英文句子中，中等幅度/正常速度省略）：`Zoom In / Zoom Out`、`Push In / Pull Out`、`Pan Left / Pan Right`、`Truck Left / Truck Right`、`Tilt Up / Tilt Down`、`Pedestal Up / Pedestal Down`、`Arc Shot`、`Tracking Shot`、`Static Shot`、`Shake Slightly / Shake Strongly`、`POV`、`Roll Clockwise / Counterclockwise`，搭配 `with small/large amplitude`、`at slow/fast speed`。
   - 说话人固定全局 ID `(S1)`、`(S2)`（合唱 `(S1,S2)`），对白原文逐字保留在 `<d>[Chinese] 原文</d>` 中；画外旁白写明 `says in an off-screen voiceover: <d>...</d> while ... lips remain completely closed`；跨镜对白使用 `<scenetrans>`，结尾截断使用 `<cutoff>`；画面可见文字用英文双引号 `""` 保留原文。
   - 关闭背景音乐时末尾固定输出 `non_diegetic_music: N/A`；禁止在写稿阶段猜测 `<Subject N>` / `<Picture N>` / `<Audio N>` 等参考编号。
2. **四教程防崩坏与去电音法则**
   - **锁死不变量**：首镜明确固定主光源方向与光照氛围、人物外貌与服装核心特征、初始构图，防止画面闪烁与人物漂移。
   - **抽象情绪转物理表演**：拆解为「起点 → 短停 → 落位」单向可见动作，不做无由头折返，认真近景不眯眼、不鼓腮、不皱眉、不哭。
   - **物理连锁响应**：风吹、雨落等由同一外力驱动发丝、衣袖、流苏与草木同向响应，头发不遮嘴，发饰稳固。
   - **跨镜连续与零冲突**：`continuous` 延续上一镜站姿与手位不重摆；一段一个核心动作、一个主运镜方向，不混搭互相打架的约束。

校验门禁（`src/storyboard-workflow.js` 的 `shotVideoPromptViolations`）在既有台词、画风、出镜角色名与禁用猜测编号校验之上，强制核对三段标题顺序、对白 `<d>` 标签以及 `non_diegetic_music: N/A`。

## 2. 音频驱动（去电音）工作流

参考实测经验，H3 直出多人对白易带金属电音；通过先合成纯净对白作为 `<Audio 1>` 再在提示词顶部由 `src/shot-video-continuity.js` 拼入：

> `[audio reuse + reference generation] Use <Audio 1> directly (fully_copy) as the primary original dialogue audio track; drive all character lip-sync, vocal delivery, facial performance, actions, and shot pacing strictly from <Audio 1> without generating conflicting synthetic speech.`

即可实现自然人声、准确情绪与稳健口型同步。

### 支持的语音合成引擎（`src/shot-dialogue-tts.js`）

| 引擎 | `.env` 配置 | 音色克隆与特性 |
|---|---|---|
| `MiniMax`（MiniMax Speech `speech-2.8-hd`） | 复用 `MINIMAX_API_KEY`、`MINIMAX_BASE_URL` / `MINIMAX_VIDEO_ENDPOINT`；可选 `MINIMAX_TTS_ENDPOINT`、`MINIMAX_TTS_MODEL`、`MINIMAX_TTS_VOICE` | 预设多款中文少女/青年/男声；克隆要求 10–300 秒样本（短样音会明确提示切换 MiMo） |
| `MiMo`（`mimo-v2.5-tts` / `mimo-v2.5-tts-voiceclone`） | 复用 `MIMO_API_KEY`、`MIMO_BASE_URL`；可选 `MIMO_TTS_MODEL`、`MIMO_TTS_VOICE` | 弹窗检测到角色短样音时自动优先选中，支持直接传入短样音克隆音色 |
| `LocalTTS`（预留本地接口） | 设置 `LOCAL_TTS_URL`（可选 `LOCAL_TTS_API_KEY`）或 `LOCAL_TTS_COMMAND`（支持 `{inputJson}` / `{outputWav}` 占位符） | 零云端依赖，适配自部署 CosyVoice / F5-TTS / Fish Speech 等本地模型 |

页面接口：`POST /api/shot-video/synthesize-dialogue-audio`（返回组装好时间轴的 32kHz 单声道 WAV `dialogue_drive_audio`）；弹窗内也支持把外部上传的 WAV/MP3 一键切换为「设为语音驱动」。附带 `dialogue_drive_audio` 时会自动跳过短 `character_audio_reference` 避免语音冲突。

## 3. 本地 H3（LocalH3）直出开关

当视频供应商选择 `LocalH3` 时，弹窗提供「**跳过 MiniMax Context-IR，直接用当前英文 H3 规范提示词交给本地 ComfyUI 出片**」复选框（请求参数 `localH3SkipContextIr: true`）：

- 开启后无需 `MINIMAX_API_KEY`，不花费 Context-IR 费用与等待时间，直接把英文 H3 规范提示词与 `<Audio 1>`/`<Picture N>` 清单提交本地 `ComfyUI`。
- 关闭时维持默认行为：先由 `MiniMax /v2/h3_context_ir` 整理再交给本地 `ComfyUI`。
- 安全守卫：向非 `LocalH3` 供应商传 `localH3SkipContextIr: true` 会直接返回 HTTP 400。
