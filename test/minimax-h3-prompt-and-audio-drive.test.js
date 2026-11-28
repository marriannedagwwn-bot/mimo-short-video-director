import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { WorkflowService } from "../src/workflow.js";
import { NO_BACKGROUND_MUSIC_SENTENCE } from "../src/validation.js";
import {
  isMiniMaxH3PromptTarget,
  shotPrompt
} from "../src/storyboard-prompts.js";
import { shotVideoPromptViolations, singleShotPromptInput } from "../src/storyboard-workflow.js";
import { oneSentenceShotPromptEditPrompt } from "../src/one-sentence-edit-prompts.js";
import {
  buildReferenceManifestText,
  DIALOGUE_DRIVE_AUDIO_SOURCE,
  resolveAuthoritativeShotVideoReferenceAssets
} from "../src/shot-video-continuity.js";
import {
  clearMiniMaxClonedVoiceCache,
  extractShotDialogueLines,
  formatMiMoStyledText,
  inferMiniMaxEmotionFromDelivery,
  normalizeTtsProvider,
  parseDialogueTimingCue,
  ShotDialogueTtsError,
  splitCommandArgs,
  synthesizeShotDialogueAudio,
  synthesizeSpeechSegment,
  ttsProviderCatalog
} from "../src/shot-dialogue-tts.js";
import { generateShotVideo, ShotVideoConfigError } from "../src/shot-video-generator.js";
import { executeGenericHttpWorker } from "../workers/generic-http-worker.mjs";
import { STORYBOARD_PLAN_VERSION, storyboardShotCharacterNames } from "../public/storyboard-plan.js";
import { LOCAL_H3_VIDEO_MODELS } from "../public/local-h3-models.js";
import { loadAppUi } from "./helpers/app-ui-harness.js";
import { createStoryboardRuntime } from "./helpers/storyboard-runtime.js";

const MINIMAX_TARGET = { provider: "MiniMax", model: "MiniMax-H3" };
const LOCAL_H3_TARGET = { provider: "LocalH3", model: LOCAL_H3_VIDEO_MODELS[0] };
const closeServer = (server) => new Promise((resolve) => server.close(() => resolve()));

function createPcmWavBuffer(durationSeconds = 1.2, sampleRate = 32000) {
  const numSamples = Math.max(1, Math.round(durationSeconds * sampleRate));
  const dataSize = numSamples * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < numSamples; i += 1) {
    buffer.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 4000), 44 + i * 2);
  }
  return buffer;
}

async function listen(t, handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => closeServer(server));
  return `http://127.0.0.1:${server.address().port}`;
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

function sendJson(res, value, status = 200) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(value));
}

async function storyboardFixture(extra = {}) {
  const workflow = new WorkflowService();
  const source = {
    frames: Array.from({ length: 3 }, (_, timestamp) => ({ timestamp, dataUrl: "data:image/jpeg;base64,AA==" })),
    metadata: { name: "fixture", duration: 60, width: 1080, height: 1920 },
    creatorProfile: { fixedCharacter: "阿岚，社区修理师", vertical: "动画", constraints: "" },
    count: 4
  };
  const upstream = await workflow.run(source);
  const variant = upstream.themeVariants.variants[0];
  const fullStory = await workflow.createFullStory({ ...source, ...upstream, variant });
  const plan = await workflow.createAnimationPlan({
    ...source, ...upstream, variant, fullStory,
    animationPlanVersion: STORYBOARD_PLAN_VERSION,
    targetAspectRatio: "16:9",
    backgroundMusicEnabled: false,
    ...extra
  });
  return { workflow, plan };
}

test("MiniMax H3 与 LocalH3 单镜提示词融合规范：三段英文结构、官方运镜/对白标记与四教程稳定性约束", () => {
  assert.equal(isMiniMaxH3PromptTarget({ provider: "MiniMax" }), true);
  assert.equal(isMiniMaxH3PromptTarget({ provider: "localh3" }), true);
  assert.equal(isMiniMaxH3PromptTarget({ provider: "Seedance" }), false);
  assert.equal(isMiniMaxH3PromptTarget({ provider: "GeminiOmni" }), false);

  const base = {
    shot: {}, visualDesign: {}, characterReferences: [],
    targetAspectRatio: "16:9", visualStyle: "动画",
    characterExpressionRules: "", backgroundMusicMode: "none",
    artStyle: "二维日系动画"
  };
  for (const target of [MINIMAX_TARGET, LOCAL_H3_TARGET]) {
    const text = shotPrompt({ ...base, target });
    assert.ok(text.startsWith("你是单镜视频提示词撰写者"), target.provider);
    for (const phrase of [
      "integrated_multimodal_description: [Shot 1]",
      "[Shot N] At MM:SS.mmm, the camera cuts to...",
      "Push In / Pull Out",
      "with small amplitude / with large amplitude",
      "<d>[Language] 原话</d>",
      "says in an off-screen voiceover:",
      "<scenetrans>",
      "<cutoff>",
      "overall_soundscape:",
      "non_diegetic_music: N/A",
      "固定主光源方向与光线氛围",
      "必须锁住的不变量",
      "环境物理连锁响应",
      "跨镜动作交接",
      "eyes stay wide open and focused",
      "严禁**写出 @图片/@视频/@音频、参考图N、图片N、<Subject N>、<Picture N>、<Video N>、<Audio N>",
      "Visual style: 二维日系动画."
    ]) {
      assert.ok(text.includes(phrase), `${target.provider} missing ${phrase}`);
    }
  }
});

test("shotVideoPromptViolations 对 MiniMax/LocalH3 校验三段结构、<d> 标签与 N/A；演示模式自然通过", async () => {
  for (const extra of [{}, { artStyle: "二维日系动画" }, { backgroundMusicEnabled: true }, { artStyle: "二维日系动画", backgroundMusicEnabled: true }]) {
    const { workflow, plan } = await storyboardFixture(extra);
    for (const target of [MINIMAX_TARGET, LOCAL_H3_TARGET]) {
      for (const { shotId } of plan.shotPlan) {
        const result = await workflow.createShotVideoPrompt({ plan, shotId, planDigest: "digest", target });
        const projected = singleShotPromptInput(plan, shotId, target);
        assert.deepEqual(shotVideoPromptViolations({ videoPrompt: result.videoPrompt }, projected), [], `${target.provider} ${shotId}`);
        assert.ok(result.videoPrompt.includes("integrated_multimodal_description:"));
        assert.ok(result.videoPrompt.includes("overall_soundscape:"));
        assert.ok(result.videoPrompt.includes("non_diegetic_music:"));
      }
    }
  }

  const projected = {
    backgroundMusicMode: "none",
    artStyle: "二维日系动画",
    target: MINIMAX_TARGET,
    shot: {
      beats: [{
        startSeconds: 0, endSeconds: 5, location: "庭院", characters: ["阿岚"],
        dialogue: [{ speaker: "阿岚", text: "我现在去。", source: "onscreen", timing: "0s" }]
      }]
    }
  };
  assert.deepEqual(
    shotVideoPromptViolations({ videoPrompt: `只有一句话，阿岚说：我现在去。${NO_BACKGROUND_MUSIC_SENTENCE}` }, projected).map((d) => d.code),
    [
      "SHOT_PROMPT_BACKGROUND_MUSIC_SENTENCE",
      "SHOT_PROMPT_ART_STYLE_MISSING",
      "SHOT_PROMPT_H3_STRUCTURE_MISSING",
      "SHOT_PROMPT_H3_DIALOGUE_TAG_MISSING"
    ]
  );

  // 一句话修改提示词对 H3 提示词列出三段结构与 non_diegetic_music: N/A 要求
  const editPrompt = oneSentenceShotPromptEditPrompt({
    instruction: "让阿岚推门快一点",
    shotId: "A01",
    videoPrompt: "integrated_multimodal_description: [Shot 1] Visual style: 二维日系动画. 阿岚 says: <d>[Chinese] 我现在去。</d>\n\noverall_soundscape: Footsteps.\n\nnon_diegetic_music: N/A",
    projected,
    characterNames: ["阿岚"]
  });
  assert.ok(editPrompt.includes("non_diegetic_music: N/A"));
  assert.ok(editPrompt.includes("必须保留在 <d>...</d> 内"));
});

test("H3 提示词带诊断重试：首次缺 <d> 与三段结构时第二次补全后通过", async () => {
  const { workflow, plan } = await storyboardFixture({ artStyle: "二维日系动画" });
  const shot = plan.shotPlan.find((s) => s.beats.some((b) => b.dialogue.length) && s.beats.some((b) => b.characters.length));
  assert.ok(shot);
  const projected = singleShotPromptInput(plan, shot.shotId, MINIMAX_TARGET);
  const names = storyboardShotCharacterNames(projected.shot);
  const lines = projected.shot.beats.flatMap((b) => b.dialogue.map((l) => l.text));
  const goodPrompt = `integrated_multimodal_description: [Shot 1] Visual style: 二维日系动画. ${names.join(", ")} in courtyard. ${lines.map((l) => `(S1) says: <d>[Chinese] ${l}</d>`).join(" ")}\n\noverall_soundscape: Quiet courtyard.\n\nnon_diegetic_music: N/A`;
  const requests = [];
  workflow.clients.MiMo = {
    async requestCompletion(req) {
      requests.push(req);
      const reply = requests.length === 1
        ? { videoPrompt: `二维日系动画。${names.join("、")}说：${lines.join("；")}` }
        : { videoPrompt: goodPrompt };
      return { parsed: reply, content: JSON.stringify(reply), finishReason: "stop", requestId: "", usage: null, raw: JSON.stringify(reply) };
    }
  };
  workflow.stageDefaults.animationPlan = { provider: "MiMo", model: "test" };
  const result = await workflow.createShotVideoPrompt({ plan, shotId: shot.shotId, planDigest: "digest", target: MINIMAX_TARGET });
  assert.equal(requests.length, 2);
  assert.match(requests[1].prompt, /SHOT_PROMPT_H3_STRUCTURE_MISSING/u);
  assert.match(requests[1].prompt, /SHOT_PROMPT_H3_DIALOGUE_TAG_MISSING/u);
  assert.equal(result.videoPrompt, goodPrompt);
});

test("音频驱动参考素材清单与权威校验：dialogue_drive_audio 输出 [audio reuse + reference generation] 并拒收非音频数据", () => {
  const manifest = buildReferenceManifestText([
    { mediaType: "image", source: "character_reference", sourceCharacterName: "小白子" },
    { mediaType: "audio", source: DIALOGUE_DRIVE_AUDIO_SOURCE, logicalName: "secret.wav" }
  ], { provider: "MiniMax" });
  assert.match(manifest, /^\[audio reuse \+ reference generation\] Use <Audio 1> directly \(fully_copy\)/u);
  assert.match(manifest, /Reference alignment: <Picture 1> is the character reference for 小白子/u);
  assert.match(manifest, /<Audio 1> is the primary original dialogue audio track to copy verbatim \(fully_copy\)/u);
  assert.doesNotMatch(manifest, /secret\.wav/u);

  const accepted = resolveAuthoritativeShotVideoReferenceAssets([
    { mediaType: "audio", source: DIALOGUE_DRIVE_AUDIO_SOURCE, name: "evil-name.wav", dataUrl: "data:audio/wav;base64,UklGRg==" }
  ], { characterReferencePrompts: [] }, { shotId: "A01" });
  assert.equal(accepted[0].name, "本镜对白驱动音频");
  assert.equal(accepted[0].source, DIALOGUE_DRIVE_AUDIO_SOURCE);

  assert.throws(() => resolveAuthoritativeShotVideoReferenceAssets([
    { mediaType: "image", source: DIALOGUE_DRIVE_AUDIO_SOURCE, dataUrl: "data:image/png;base64,AA==" }
  ], { characterReferencePrompts: [] }, { shotId: "A01" }), (error) => error.code === "SHOT_VIDEO_DIALOGUE_DRIVE_AUDIO_INVALID");
});

test("shot-dialogue-tts：MiniMax / MiMo / MiMo 音色克隆 / LocalTTS HTTP+CLI 合成与多段拼接及 fail-closed 拦截", async (t) => {
  assert.equal(normalizeTtsProvider("minimax"), "MiniMax");
  assert.equal(normalizeTtsProvider("mimo"), "MiMo");
  assert.equal(normalizeTtsProvider("local_tts"), "LocalTTS");
  assert.deepEqual(splitCommandArgs(`python3 "/tmp/a b/tts.py" --mode 'fast'`), ["python3", "/tmp/a b/tts.py", "--mode", "fast"]);

  const wav1 = createPcmWavBuffer(1.2);
  const wav2 = createPcmWavBuffer(1.3);
  const miniMaxPosts = [];
  const mimoPosts = [];
  const localPosts = [];

  const miniMaxBase = await listen(t, async (req, res) => {
    const body = JSON.parse((await readBody(req)).toString("utf8"));
    miniMaxPosts.push({ url: req.url, auth: req.headers.authorization, body });
    sendJson(res, { base_resp: { status_code: 0, status_msg: "success" }, data: { audio: wav1.toString("hex") } });
  });

  const mimoBase = await listen(t, async (req, res) => {
    const body = JSON.parse((await readBody(req)).toString("utf8"));
    mimoPosts.push({ url: req.url, auth: req.headers.authorization, body });
    const wav = mimoPosts.length === 1 ? wav1 : wav2;
    sendJson(res, { choices: [{ message: { audio: { data: wav.toString("base64") } } }] });
  });

  const localHttpBase = await listen(t, async (req, res) => {
    const body = JSON.parse((await readBody(req)).toString("utf8"));
    localPosts.push(body);
    res.writeHead(200, { "content-type": "audio/wav" });
    res.end(wav1);
  });

  const catalog = ttsProviderCatalog({
    MINIMAX_API_KEY: "mm-key",
    MINIMAX_BASE_URL: miniMaxBase,
    MIMO_API_KEY: "mi-key",
    MIMO_BASE_URL: `${mimoBase}/v1`,
    LOCAL_TTS_URL: localHttpBase
  });
  assert.equal(catalog.MiniMax.configured, true);
  assert.equal(catalog.MiMo.configured, true);
  assert.equal(catalog.LocalTTS.configured, true);
  assert.equal(ttsProviderCatalog({}).MiniMax.configured, false);

  // 1) MiniMax Speech hex 解码
  const mmResult = await synthesizeSpeechSegment({
    provider: "MiniMax",
    text: "下雨天别跑太快。",
    voice: "female-shaonv",
    speed: 1.1,
    emotion: "happy",
    env: { MINIMAX_API_KEY: "mm-key", MINIMAX_BASE_URL: miniMaxBase }
  });
  assert.equal(mmResult.buffer.equals(wav1), true);
  assert.equal(miniMaxPosts[0].url, "/v1/t2a_v2");
  assert.equal(miniMaxPosts[0].body.voice_setting.speed, 1.1);
  assert.equal(miniMaxPosts[0].body.voice_setting.emotion, "happy");

  // MiniMax 短样音 (<10s) 克隆必须 fail closed
  await assert.rejects(() => synthesizeSpeechSegment({
    provider: "MiniMax",
    text: "测试",
    useVoiceClone: true,
    referenceAudioDataUrl: `data:audio/wav;base64,${wav1.toString("base64")}`,
    env: { MINIMAX_API_KEY: "mm-key", MINIMAX_BASE_URL: miniMaxBase }
  }), (error) => error instanceof ShotDialogueTtsError && error.code === "TTS_VOICE_CLONE_SAMPLE_DURATION_INVALID");

  // 2) MiMo TTS 多段对白合成 + 自动角色短样音克隆 + 真实 ffmpeg 时间轴组装
  const shot = {
    shotId: "A01",
    durationSeconds: 5,
    beats: [
      { startSeconds: 0, endSeconds: 2, dialogue: [{ speaker: "小白子", text: "快看那朵云！", source: "onscreen", timing: "惊喜" }] },
      { startSeconds: 2, endSeconds: 5, dialogue: [{ speaker: "阿岚", text: "别急，伞拿稳了。", source: "onscreen", timing: "叮嘱" }] }
    ]
  };
  const charRefs = [{
    characterName: "小白子",
    referenceAudioClips: [{ id: "c1", label: "样音", dataUrl: `data:audio/wav;base64,${wav1.toString("base64")}`, durationSeconds: 1.2, sizeBytes: wav1.length }]
  }];
  const multiResult = await synthesizeShotDialogueAudio({
    shot,
    characterReferences: charRefs,
    provider: "MiMo",
    useCharacterVoiceClone: true,
    env: { MIMO_API_KEY: "mi-key", MIMO_BASE_URL: `${mimoBase}/v1` }
  });
  assert.equal(mimoPosts.length, 2);
  assert.equal(mimoPosts[0].body.model, "mimo-v2.5-tts-voiceclone", "小白子有样音自动切音色克隆");
  assert.equal(mimoPosts[1].body.model, "mimo-v2.5-tts", "阿岚无样音使用标准音色");
  assert.match(multiResult.dataUrl, /^data:audio\/wav;base64,/u);
  assert.equal(multiResult.source, DIALOGUE_DRIVE_AUDIO_SOURCE);
  assert.equal(multiResult.segments.length, 2);
  assert.ok(multiResult.durationSeconds >= 2.4 && multiResult.durationSeconds <= 15);

  // 3) LocalTTS HTTP 与 CLI 模式
  const localHttpResult = await synthesizeSpeechSegment({
    provider: "LocalTTS",
    text: "本地测试。",
    env: { LOCAL_TTS_URL: localHttpBase }
  });
  assert.equal(localHttpResult.buffer.equals(wav1), true);
  assert.equal(localPosts[0].text, "本地测试。");

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "local-tts-cli-"));
  t.after(() => fs.rm(tmpDir, { recursive: true, force: true }));
  const fakeCliPath = path.join(tmpDir, "fake-tts.mjs");
  const wavB64 = wav1.toString("base64");
  await fs.writeFile(fakeCliPath, `import fs from "node:fs";
const args = process.argv.slice(2);
const outPath = args[args.indexOf("--output") + 1];
fs.writeFileSync(outPath, Buffer.from("${wavB64}", "base64"));
`);
  const cliResult = await synthesizeSpeechSegment({
    provider: "LocalTTS",
    text: "命令行测试。",
    env: { LOCAL_TTS_COMMAND: `"${process.execPath}" "${fakeCliPath}" --input {inputJson} --output {outputWav}` }
  });
  assert.equal(cliResult.buffer.equals(wav1), true);

  // 4) 无对白与超 15 秒拒绝截断
  assert.deepEqual(extractShotDialogueLines({ beats: [{ dialogue: [] }] }), []);
  await assert.rejects(() => synthesizeShotDialogueAudio({ shot: { beats: [{ dialogue: [] }] }, provider: "MiMo", env: { MIMO_API_KEY: "k" } }),
    (error) => error.code === "SHOT_DIALOGUE_EMPTY");

  const longWav = createPcmWavBuffer(15.6);
  const longResultProbe = async () => 15.6;
  await assert.rejects(() => synthesizeShotDialogueAudio({
    shot,
    provider: "LocalTTS",
    useCharacterVoiceClone: false,
    env: { LOCAL_TTS_URL: localHttpBase },
    audioProbe: longResultProbe,
    audioAssembler: async () => longWav
  }), (error) => error.code === "SHOT_DIALOGUE_AUDIO_TOO_LONG");
});

test("LocalH3 跳过 Context-IR 直出模式：无需 MINIMAX_API_KEY、不调 Context-IR、透传英文与音频驱动清单给 ComfyUI；非 LocalH3 拒绝", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "local-h3-direct-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const comfyCalls = { uploads: [], workflows: [] };
  const comfyBase = await listen(t, async (req, res) => {
    const url = new URL(req.url, "http://fake");
    if (req.method === "GET" && url.pathname === "/object_info/UNETLoader") {
      return sendJson(res, { UNETLoader: { input: { required: { unet_name: [["minimax_h3_ref2va_pruned_int8_convrot.safetensors"]] } } } });
    }
    if (req.method === "POST" && url.pathname === "/upload/image") {
      const form = await new Response(await readBody(req), { headers: { "content-type": req.headers["content-type"] } }).formData();
      const file = form.get("image");
      comfyCalls.uploads.push({ filename: file.name, subfolder: form.get("subfolder") });
      return sendJson(res, { name: file.name, subfolder: form.get("subfolder"), type: "input" });
    }
    if (req.method === "POST" && url.pathname === "/prompt") {
      comfyCalls.workflows.push(JSON.parse((await readBody(req)).toString("utf8")).prompt);
      return sendJson(res, { prompt_id: "p-direct", number: 1, node_errors: {} });
    }
    if (req.method === "GET" && url.pathname === "/history/p-direct") {
      return sendJson(res, {
        "p-direct": {
          status: { status_str: "success", completed: true, messages: [] },
          outputs: { 92: { images: [{ filename: "direct.mp4", subfolder: "out", type: "output" }] } }
        }
      });
    }
    if (req.method === "GET" && url.pathname === "/view") {
      res.writeHead(200, { "content-type": "video/mp4" });
      return res.end(Buffer.alloc(600, 7));
    }
    sendJson(res, {}, 404);
  });

  const savedEnv = {
    MINIMAX_API_KEY: process.env.MINIMAX_API_KEY,
    LOCAL_H3_COMFYUI_URL: process.env.LOCAL_H3_COMFYUI_URL,
    MINIMAX_VIDEO_ENDPOINT: process.env.MINIMAX_VIDEO_ENDPOINT
  };
  t.after(() => {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
  delete process.env.MINIMAX_API_KEY;
  process.env.LOCAL_H3_COMFYUI_URL = comfyBase;
  process.env.MINIMAX_VIDEO_ENDPOINT = "http://127.0.0.1:1/v2/video_generation"; // 若调 Context-IR 必挂

  const wav = createPcmWavBuffer(2.4);
  const directVideoPrompt = "integrated_multimodal_description: [Shot 1] 2D anime, 小白子 holds umbrella. (S1) says: <d>[Chinese] 出发！</d>\n\noverall_soundscape: Light rain.\n\nnon_diegetic_music: N/A";

  const generated = await generateShotVideo({
    outputRoot: path.join(root, "generated-videos"),
    publicBasePath: "/generated-videos/test",
    videoProvider: "LocalH3",
    videoModel: LOCAL_H3_VIDEO_MODELS[0],
    generationMode: "all_reference",
    aspectRatio: "16:9",
    localH3SkipContextIr: true,
    referenceAssets: [
      { mediaType: "image", name: "char.png", dataUrl: `data:image/png;base64,${Buffer.from("png").toString("base64")}`, source: "character_reference", sourceCharacterName: "小白子" },
      { mediaType: "audio", name: "drive.wav", dataUrl: `data:audio/wav;base64,${wav.toString("base64")}`, source: DIALOGUE_DRIVE_AUDIO_SOURCE }
    ],
    videoOutputProbe: async () => 5.0,
    shot: { shotId: "A01", durationSeconds: 5, videoPrompt: directVideoPrompt }
  });

  assert.equal(generated.videos.length, 1);
  assert.equal(generated.receipt.contextIr.skipped, true);
  assert.equal(generated.receipt.contextIr.reason, "user_direct_h3_prompt");
  assert.equal(comfyCalls.workflows.length, 1);
  const refNode = Object.values(comfyCalls.workflows[0]).find((n) => n.class_type === "MiniMaxH3ReferenceToVideo");
  assert.match(refNode.inputs.prompt, /^\[audio reuse \+ reference generation\] Use <Audio 1> directly \(fully_copy\)/u);
  assert.ok(refNode.inputs.prompt.includes(directVideoPrompt));
  assert.equal(comfyCalls.uploads.length, 2);

  // 非 LocalH3 不允许传 localH3SkipContextIr: true
  await assert.rejects(() => generateShotVideo({
    outputRoot: path.join(root, "generated-videos"),
    videoProvider: "Seedance",
    generationMode: "all_reference",
    localH3SkipContextIr: true,
    shot: { shotId: "A01", durationSeconds: 5, videoPrompt: "test" }
  }), (error) => error instanceof ShotVideoConfigError && /仅适用于本地 H3/u.test(error.message));

  // worker 也同样允许 skipContextIr 走子进程路径而无需 Context-IR
  const directConfigPath = path.join(root, "direct-worker.json");
  await fs.writeFile(directConfigPath, JSON.stringify({ endpoint: comfyBase }));
  const audioFile = path.join(root, "drive.wav");
  const imgFile = path.join(root, "ref.png");
  await Promise.all([fs.writeFile(audioFile, wav), fs.writeFile(imgFile, "png")]);
  const workerReceipt = await executeGenericHttpWorker({
    config: directConfigPath,
    output: path.join(root, "worker-direct.mp4"),
    request: {
      taskId: "direct-1",
      capability: "all_reference_video_generation",
      outputKey: "preview.A01",
      provider: "LocalH3",
      model: LOCAL_H3_VIDEO_MODELS[0],
      prompt: directVideoPrompt,
      inputArtifacts: [
        { path: imgFile, mediaType: "image", role: "reference_image" },
        { path: audioFile, mediaType: "audio", role: "reference_audio" }
      ],
      parameters: { durationSeconds: 5, aspectRatio: "16:9", skipContextIr: true }
    }
  });
  assert.equal(workerReceipt.contextIr.skipped, true);
  assert.equal(crypto.createHash("sha256").update(directVideoPrompt).digest("hex"), workerReceipt.contextIr.expandedPromptSha256);
});

test("服务端集成：/api/health 暴露 tts 目录，/api/shot-video/synthesize-dialogue-audio 全链路可合成且校验 localH3SkipContextIr", async (t) => {
  const wav = createPcmWavBuffer(2.4);
  const fakeTtsBase = await listen(t, async (_req, res) => {
    sendJson(res, { base_resp: { status_code: 0 }, data: { audio: wav.toString("hex") } });
  });
  const runtime = await createStoryboardRuntime({
    env: { MINIMAX_API_KEY: "test-mm-key", MINIMAX_TTS_ENDPOINT: `${fakeTtsBase}/v1/t2a_v2` }
  });
  t.after(() => runtime.close());
  const committedPlan = await runtime.store.commitArtifact({
    ...runtime.run,
    artifactId: `animationPlan:${runtime.variant.id}`,
    artifactType: "animationPlan",
    content: runtime.plan,
    dependencies: [runtime.refs[`fullStory:${runtime.variant.id}`], runtime.refs.visualGuardrails],
    requestId: "fixture-plan",
    expectedCurrentRevision: null,
    createMediaNamespace: true
  });
  const productionContext = {
    projectId: runtime.run.projectId,
    runId: runtime.run.runId,
    planArtifactId: committedPlan.lineage.artifactId,
    planRevision: committedPlan.lineage.revision,
    planDigest: committedPlan.lineage.contentDigest,
    mediaNamespace: committedPlan.lineage.mediaNamespace
  };

  const healthHttp = await fetch(`${runtime.base}/api/health`);
  const healthBody = await healthHttp.json();
  assert.equal(healthHttp.status, 200);
  assert.equal(healthBody.tts.MiniMax.configured, true);
  assert.equal(healthBody.tts.LocalTTS.configured, false);

  const shotWithDialogue = runtime.plan.shotPlan.find((s) => s.beats.some((b) => b.dialogue.length));
  assert.ok(shotWithDialogue);
  const ttsHttp = await fetch(`${runtime.base}/api/shot-video/synthesize-dialogue-audio`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      productionContext,
      selectedVariantId: runtime.variant.id,
      shotId: shotWithDialogue.shotId,
      animationPromptSchemaVersion: STORYBOARD_PLAN_VERSION,
      provider: "MiniMax",
      voice: "female-shaonv",
      speed: 1.0,
      useCharacterVoiceClone: false
    })
  });
  const ttsBody = await ttsHttp.json();
  assert.equal(ttsHttp.status, 200);
  assert.equal(ttsBody.ok, true);
  assert.equal(ttsBody.audio.source, DIALOGUE_DRIVE_AUDIO_SOURCE);
  assert.match(ttsBody.audio.dataUrl, /^data:audio\/wav;base64,/u);

  // 非 LocalH3 提交 localH3SkipContextIr: true 被 400 拒绝
  const badTaskHttp = await fetch(`${runtime.base}/api/tasks/create`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      kind: "shotVideo",
      projectId: runtime.run.projectId,
      runId: runtime.run.runId,
      input: {
        variantId: runtime.variant.id,
        shotId: shotWithDialogue.shotId,
        generationMode: "all_reference",
        modelOverrides: { shotVideo: { provider: "Seedance", model: "doubao-seedance-2-0-260128" } },
        localH3SkipContextIr: true,
        animationPromptSchemaVersion: STORYBOARD_PLAN_VERSION
      }
    })
  });
  const badTaskBody = await badTaskHttp.json();
  assert.equal(badTaskHttp.status, 400);
  assert.match(badTaskBody.error, /仅适用于本地 H3/u);
});

test("前端 UI：MiniMax/LocalH3 显示对白音频驱动面板、跳过 Context-IR 开关、抑制重复样音与直出回执展示", async () => {
  const fetchCalls = [];
  const fakeWavUrl = `data:audio/wav;base64,${createPcmWavBuffer(1.2).toString("base64")}`;
  const app = await loadAppUi({
    story: true,
    plan: true,
    fetch: async (url, init) => {
      fetchCalls.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : null });
      if (String(url) === "/api/shot-video/synthesize-dialogue-audio") {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              ok: true,
              audio: {
                id: "dialogue-drive-test1",
                mediaType: "audio",
                source: DIALOGUE_DRIVE_AUDIO_SOURCE,
                name: "本镜对白驱动音频（MiniMax · 1.20秒）",
                dataUrl: fakeWavUrl,
                sizeBytes: 76844,
                durationSeconds: 1.2,
                provider: "MiniMax",
                warnings: []
              },
              result: {
                audio: {
                  id: "dialogue-drive-test1",
                  mediaType: "audio",
                  source: DIALOGUE_DRIVE_AUDIO_SOURCE,
                  name: "本镜对白驱动音频（MiniMax · 1.20秒）",
                  dataUrl: fakeWavUrl,
                  sizeBytes: 76844,
                  durationSeconds: 1.2,
                  provider: "MiniMax",
                  warnings: []
                }
              }
            };
          }
        };
      }
      if (String(url) === "/api/tasks/create") {
        return {
          ok: true,
          status: 200,
          async json() {
            return { ok: true, task: { taskId: "t-1", kind: "shotVideo", status: "completed", result: { videos: [] } } };
          }
        };
      }
      throw new Error(`Unexpected fetch ${url}`);
    }
  });

  app.state.ttsCatalog = {
    MiniMax: { provider: "MiniMax", label: "MiniMax Speech", configured: true, voices: [{ id: "female-shaonv", label: "少女" }], defaultVoice: "female-shaonv" },
    MiMo: { provider: "MiMo", label: "MiMo TTS", configured: true, voices: [{ id: "茉莉", label: "茉莉" }], defaultVoice: "茉莉" },
    LocalTTS: { provider: "LocalTTS", label: "本地 TTS", configured: false, voices: [{ id: "default", label: "默认" }], defaultVoice: "default" }
  };

  // 1) Seedance 时隐藏 H3 面板
  app.state.modelOverrides = { shotVideo: { provider: "Seedance", model: "doubao-seedance-2-0-260128" } };
  app.renderShotVideoH3Controls();
  assert.equal(app.elements.shotVideoH3Controls.classList.contains("hidden"), true);

  // 2) LocalH3 时显示 H3 面板及「跳过 Context-IR」开关
  app.state.production.artifacts["animationPlan:V2"] = {
    artifactId: "animationPlan:V2",
    artifactType: "animationPlan",
    status: "current",
    revision: "rev-plan-1",
    contentDigest: "digest-plan-1",
    mediaNamespace: "project/run/ns1"
  };
  app.state.modelOverrides = { shotVideo: { provider: "LocalH3", model: LOCAL_H3_VIDEO_MODELS[0] } };
  const charRef = app.state.animationPlans.V2.characterReferencePrompts[0];
  charRef.referenceImageDataUrl = `data:image/png;base64,${Buffer.from("img1").toString("base64")}`;
  charRef.referenceAudioClips = [
    { id: "clip-1", label: "样音1", dataUrl: `data:audio/wav;base64,${Buffer.from("clip1").toString("base64")}`, durationSeconds: 2.0, sizeBytes: 1200 }
  ];
  const shot = app.state.animationPlans.V2.shotPlan[0];
  shot.beats[0].characters = [charRef.characterName];
  shot.beats[0].dialogue = [{ speaker: charRef.characterName, text: "走吧！", source: "onscreen", timing: "0s" }];
  app.state.shotVideoGeneration.open = true;
  app.state.shotVideoGeneration.shotId = shot.shotId;
  app.renderShotVideoH3Controls();
  assert.equal(app.elements.shotVideoH3Controls.classList.contains("hidden"), false);
  assert.equal(app.elements.shotVideoLocalH3SkipContextIrRow.classList.contains("hidden"), false);

  // 有角色样音且 MiMo 可用时自动优先 MiMo
  assert.equal(app.state.shotVideoGeneration.ttsProvider, "MiMo");

  // 未合成驱动音频前包含 character_audio_reference；合成驱动音频后抑制重复 character_audio_reference
  assert.equal(app.allReferenceAssetDescriptors(shot.shotId).some((a) => a.source === "character_audio_reference"), true);
  await app.synthesizeShotDialogueDriveAudio();
  const afterAssets = app.allReferenceAssetDescriptors(shot.shotId);
  assert.equal(afterAssets.some((a) => a.source === DIALOGUE_DRIVE_AUDIO_SOURCE), true);
  assert.equal(afterAssets.some((a) => a.source === "character_audio_reference"), false);
  assert.match(app.renderShotVideoReferenceList(shot.shotId), /语音驱动/u);
  const ttsFetchCall = fetchCalls.find((c) => c.url === "/api/shot-video/synthesize-dialogue-audio");
  assert.ok(ttsFetchCall);
  assert.equal(ttsFetchCall.body.productionContext.planArtifactId, "animationPlan:V2");

  // 上传音频可切换为语音驱动
  app.state.shotVideoGeneration.dialogueDriveAudio = null;
  app.state.shotVideoGeneration.referenceAssets = [
    { id: "up-audio-1", mediaType: "audio", name: "ext.wav", dataUrl: fakeWavUrl, sizeBytes: 1000, durationSeconds: 1.2, source: "upload" }
  ];
  app.toggleUploadedAudioDriveSource("up-audio-1");
  assert.equal(app.state.shotVideoGeneration.referenceAssets[0].source, DIALOGUE_DRIVE_AUDIO_SOURCE);

  // 勾选跳过 Context-IR 时，resolution hint 实时变化且直出回执正确渲染
  app.state.providers = { LocalH3: { resolutionDefaults: { [LOCAL_H3_VIDEO_MODELS[0]]: { value: "768P", source: "code_default", error: "" } } } };
  app.state.shotVideoGeneration.localH3SkipContextIr = true;
  app.renderShotVideoResolutionControl();
  assert.match(app.elements.shotVideoResolutionHint.textContent, /已勾选跳过 Context-IR/u);
  app.setShotVideoStateItem("A01", {
    status: "ready",
    selectedIndex: 0,
    result: {
      provider: "LocalH3",
      model: LOCAL_H3_VIDEO_MODELS[0],
      videos: [{
        outputUrl: "/generated-videos/direct.mp4",
        provider: "LocalH3",
        model: LOCAL_H3_VIDEO_MODELS[0],
        receipt: { contextIr: { skipped: true, expandedPrompt: "integrated_multimodal_description: [Shot 1] direct" } }
      }]
    }
  }, "V2");
  assert.match(app.renderShotVideoResult("A01"), /直出，已跳过 Context-IR/u);
});

test("对白语气联动：fullStory.deliveryOrSubtext 驱动 MiMo <style>、MiniMax emotion 映射、服务端自动读取与 UI 逐句面板", async (t) => {
  // 1) delivery -> MiniMax emotion & MiMo <style> & timing 时间点/说话情境解析
  assert.equal(inferMiniMaxEmotionFromDelivery("豪爽热情，带着对辛勤劳动的赞许与犒赏"), "happy");
  assert.equal(inferMiniMaxEmotionFromDelivery("急促而又奶声奶气的呼痛与慌乱倒手叫声"), "fearful");
  assert.equal(inferMiniMaxEmotionFromDelivery("轻声温柔安慰"), "whisper");
  assert.equal(
    formatMiMoStyledText("辛苦小工友了！趁热吃，甜掉牙的蜜薯！", "豪爽热情，带着对辛勤劳动的赞许与犒赏"),
    "<style>豪爽热情，带着对辛勤劳动的赞许与犒赏</style>辛苦小工友了！趁热吃，甜掉牙的蜜薯！"
  );
  assert.deepEqual(
    parseDialogueTimingCue("04-08秒，大叔揭盖递红薯时说出", { beatStartSeconds: 4, beatEndSeconds: 8 }),
    { startSeconds: 4, endSeconds: 8, actionCue: "大叔揭盖递红薯时说出", hasExplicitTime: true }
  );
  assert.deepEqual(
    parseDialogueTimingCue("10-12秒，闻到香气凑上前时喊出", { beatStartSeconds: 8, beatEndSeconds: 12 }),
    { startSeconds: 10, endSeconds: 12, actionCue: "闻到香气凑上前时喊出", hasExplicitTime: true }
  );
  assert.deepEqual(
    parseDialogueTimingCue("00:08.500 喊出", { beatStartSeconds: 8, beatEndSeconds: 12 }),
    { startSeconds: 8.5, endSeconds: 12, actionCue: "喊出", hasExplicitTime: true }
  );
  assert.deepEqual(
    parseDialogueTimingCue("3秒后说出", { beatStartSeconds: 8, beatEndSeconds: 12 }),
    { startSeconds: 8, endSeconds: 12, actionCue: "3秒后说出", hasExplicitTime: false }
  );

  // 2) 同台词跨场不串戏（S1 vs S3 同样叫「鲸！」各自匹配自己场次的语气）
  const fullStory = {
    sceneScript: [
      {
        sceneId: "S1",
        dialogue: [
          { speaker: "牛大叔", line: "辛苦小工友了！趁热吃，甜掉牙的蜜薯！", deliveryOrSubtext: "豪爽热情，带着对辛勤劳动的赞许与犒赏" },
          { speaker: "小鲸鱼", line: "鲸！", deliveryOrSubtext: "嘴馋兴奋，急切想要品尝" }
        ]
      },
      {
        sceneId: "S3",
        dialogue: [
          { speaker: "小鲸鱼", line: "鲸！", deliveryOrSubtext: "坚定干脆的一声回应，表达完全赞同" }
        ]
      }
    ]
  };
  const shotS1 = {
    shotId: "A01",
    durationSeconds: 12,
    beats: [
      {
        startSeconds: 4,
        endSeconds: 8,
        sourceSceneIds: ["S1"],
        dialogue: [{ speaker: "牛大叔", text: "辛苦小工友了！趁热吃，甜掉牙的蜜薯！", timing: "04-08秒，大叔揭盖递红薯时说出" }]
      },
      {
        startSeconds: 8,
        endSeconds: 12,
        sourceSceneIds: ["S1"],
        dialogue: [{ speaker: "小鲸鱼", text: "鲸！", timing: "10-12秒，闻到香气凑上前时喊出" }]
      }
    ]
  };
  const shotS3 = {
    shotId: "A03",
    durationSeconds: 6,
    beats: [
      {
        startSeconds: 0,
        endSeconds: 4,
        sourceSceneIds: ["S3"],
        dialogue: [{ speaker: "小鲸鱼", text: "鲸！", timing: "片段内" }]
      }
    ]
  };
  const extractedS1 = extractShotDialogueLines(shotS1, { fullStory });
  const extractedS3 = extractShotDialogueLines(shotS3, { fullStory });
  assert.equal(extractedS1[0].delivery, "豪爽热情，带着对辛勤劳动的赞许与犒赏");
  assert.equal(extractedS1[1].delivery, "嘴馋兴奋，急切想要品尝");
  assert.equal(extractedS3[0].delivery, "坚定干脆的一声回应，表达完全赞同");

  // 3) MiMo 与 MiniMax 实际请求体携带语气提示且不再误送「04-08秒」时间说明
  const wav = createPcmWavBuffer(1.2);
  const mimoReqs = [];
  const miniMaxReqs = [];
  const mimoBase = await listen(t, async (req, res) => {
    mimoReqs.push(JSON.parse((await readBody(req)).toString("utf8")));
    sendJson(res, { choices: [{ message: { audio: { data: wav.toString("base64") } } }] });
  });
  const miniMaxBase = await listen(t, async (req, res) => {
    miniMaxReqs.push(JSON.parse((await readBody(req)).toString("utf8")));
    sendJson(res, { base_resp: { status_code: 0 }, data: { audio: wav.toString("hex") } });
  });

  const mimoOut = await synthesizeShotDialogueAudio({
    shot: shotS1,
    fullStory,
    characterReferences: [{ characterName: "牛大叔", storyRole: "配角", identity: "热情烤红薯大叔" }],
    provider: "MiMo",
    useCharacterVoiceClone: false,
    env: { MIMO_API_KEY: "mi-k", MIMO_BASE_URL: `${mimoBase}/v1` }
  });
  assert.equal(mimoReqs[0].messages[1].content, "<style>豪爽热情，带着对辛勤劳动的赞许与犒赏</style>辛苦小工友了！趁热吃，甜掉牙的蜜薯！");
  assert.match(mimoReqs[0].messages[0].content, /角色「牛大叔」（配角，热情烤红薯大叔）/u);
  assert.match(mimoReqs[0].messages[0].content, /豪爽热情，带着对辛勤劳动的赞许与犒赏/u);
  assert.match(mimoReqs[0].messages[0].content, /说话情境：大叔揭盖递红薯时说出/u);
  assert.doesNotMatch(mimoReqs[0].messages[0].content, /04-08秒/u);
  assert.equal(mimoOut.segments[0].delivery, "豪爽热情，带着对辛勤劳动的赞许与犒赏");
  assert.equal(mimoOut.segments[0].startSeconds, 4, "牛大叔按 timing 对齐 4s");
  assert.equal(mimoOut.segments[1].startSeconds, 10, "小鲸鱼按「10-12秒」对齐到 10s，而非 beat 起点的 8s");
  assert.equal(mimoOut.durationSeconds, 12, "整轨尾部静音补齐至分镜 12 秒，与右栏画面总时长一致");

  const miniMaxOut = await synthesizeShotDialogueAudio({
    shot: {
      shotId: "A02",
      durationSeconds: 8,
      beats: [
        { startSeconds: 0, endSeconds: 3, sourceSceneIds: ["S1"], dialogue: [{ speaker: "牛大叔", text: "辛苦小工友了！趁热吃，甜掉牙的蜜薯！", timing: "04-08秒" }] },
        { startSeconds: 4, endSeconds: 7, dialogue: [{ speaker: "小白子", text: "嗷！嗷！嗷呜！", deliveryOrSubtext: "急促而又奶声奶气的呼痛与慌乱倒手叫声", timing: "片段内" }] }
      ]
    },
    fullStory,
    provider: "MiniMax",
    useCharacterVoiceClone: false,
    env: { MINIMAX_API_KEY: "mm-k", MINIMAX_BASE_URL: miniMaxBase }
  });
  assert.equal(miniMaxReqs[0].voice_setting.emotion, "happy");
  assert.equal(miniMaxReqs[1].voice_setting.emotion, "fearful");
  assert.equal(miniMaxOut.segments[0].emotion, "happy");
  assert.equal(miniMaxOut.segments[1].emotion, "fearful");

  // 4) 服务端从 Run 自动取回 fullStory 注入对白语气并支持逐句覆盖
  const runtime = await createStoryboardRuntime({
    env: { MINIMAX_API_KEY: "srv-mm-k", MINIMAX_TTS_ENDPOINT: `${miniMaxBase}/v1/t2a_v2` }
  });
  t.after(() => runtime.close());
  const committedPlan = await runtime.store.commitArtifact({
    ...runtime.run,
    artifactId: `animationPlan:${runtime.variant.id}`,
    artifactType: "animationPlan",
    content: runtime.plan,
    dependencies: [runtime.refs[`fullStory:${runtime.variant.id}`], runtime.refs.visualGuardrails],
    requestId: "fixture-plan-delivery",
    expectedCurrentRevision: null,
    createMediaNamespace: true
  });
  const shotWithDialogue = runtime.plan.shotPlan.find((s) => s.beats.some((b) => b.dialogue.length));
  const srvRes = await fetch(`${runtime.base}/api/shot-video/synthesize-dialogue-audio`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      productionContext: {
        projectId: runtime.run.projectId,
        runId: runtime.run.runId,
        planArtifactId: committedPlan.lineage.artifactId,
        planRevision: committedPlan.lineage.revision,
        planDigest: committedPlan.lineage.contentDigest,
        mediaNamespace: committedPlan.lineage.mediaNamespace
      },
      selectedVariantId: runtime.variant.id,
      shotId: shotWithDialogue.shotId,
      animationPromptSchemaVersion: STORYBOARD_PLAN_VERSION,
      provider: "MiniMax",
      useCharacterVoiceClone: false,
      linesOverride: [{ voice: "male-qn-badao" }]
    })
  });
  const srvBody = await srvRes.json();
  assert.equal(srvRes.status, 200);
  assert.ok(srvBody.audio.segments[0].delivery.length > 0, "服务端应自动从 fullStory 带出 deliveryOrSubtext");
  assert.equal(srvBody.audio.segments[0].voiceId, "male-qn-badao");

  // 5) 前端 UI 渲染逐句语气与音色面板并把编辑后的语气提交给服务端
  const uiFetches = [];
  const fakeWavUrl = `data:audio/wav;base64,${createPcmWavBuffer(2.2).toString("base64")}`;
  const app = await loadAppUi({
    story: true,
    plan: true,
    fetch: async (url, init) => {
      uiFetches.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : null });
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            ok: true,
            audio: {
              id: "ui-dl-1", mediaType: "audio", source: DIALOGUE_DRIVE_AUDIO_SOURCE,
              name: "本镜对白驱动音频", dataUrl: fakeWavUrl, sizeBytes: 1000, durationSeconds: 2.2,
              segments: [{ index: 0, delivery: "豪爽热情加倍" }], warnings: []
            },
            result: {
              audio: {
                id: "ui-dl-1", mediaType: "audio", source: DIALOGUE_DRIVE_AUDIO_SOURCE,
                name: "本镜对白驱动音频", dataUrl: fakeWavUrl, sizeBytes: 1000, durationSeconds: 2.2,
                segments: [{ index: 0, delivery: "豪爽热情加倍" }], warnings: []
              }
            }
          };
        }
      };
    }
  });
  app.state.ttsCatalog = {
    MiniMax: { provider: "MiniMax", label: "MiniMax Speech", configured: true, voices: [{ id: "male-qn-badao", label: "低沉男声" }, { id: "female-shaonv", label: "少女" }], defaultVoice: "female-shaonv" },
    MiMo: { provider: "MiMo", label: "MiMo TTS", configured: true, voices: [{ id: "茉莉", label: "茉莉" }, { id: "白桦", label: "白桦" }], defaultVoice: "茉莉" },
    LocalTTS: { provider: "LocalTTS", label: "本地 TTS", configured: false, voices: [{ id: "default", label: "默认" }], defaultVoice: "default" }
  };
  app.state.production.artifacts["animationPlan:V2"] = {
    artifactId: "animationPlan:V2", artifactType: "animationPlan", status: "current",
    revision: "r1", contentDigest: "d1", mediaNamespace: "p/r/n"
  };
  app.state.modelOverrides = { shotVideo: { provider: "MiniMax", model: "MiniMax-H3" } };
  const uiShot = app.state.animationPlans.V2.shotPlan[0];
  app.state.fullStories.V2.sceneScript[0].dialogue = [
    { speaker: "牛大叔", line: "辛苦小工友了！趁热吃，甜掉牙的蜜薯！", deliveryOrSubtext: "豪爽热情，带着对辛勤劳动的赞许与犒赏" }
  ];
  uiShot.beats[0].sourceSceneIds = [app.state.fullStories.V2.sceneScript[0].sceneId];
  uiShot.beats[0].dialogue = [
    { speaker: "牛大叔", text: "辛苦小工友了！趁热吃，甜掉牙的蜜薯！", source: "onscreen", timing: "04-08秒" }
  ];
  app.state.shotVideoGeneration.open = true;
  app.state.shotVideoGeneration.shotId = uiShot.shotId;
  app.state.shotVideoGeneration.ttsProvider = "MiMo";
  app.renderShotVideoH3Controls();
  assert.equal(app.elements.shotVideoTtsLines.classList.contains("hidden"), false);
  assert.match(app.elements.shotVideoTtsLines.innerHTML, /豪爽热情，带着对辛勤劳动的赞许与犒赏/u);
  assert.match(app.elements.shotVideoTtsLines.innerHTML, /shot-video-tts-line-time/u);
  app.state.shotVideoGeneration.ttsLineOverrides[`${uiShot.shotId}:0`] = { voice: "白桦", delivery: "豪爽热情加倍" };
  await app.synthesizeShotDialogueDriveAudio();
  const ttsReq = uiFetches.find((c) => c.url === "/api/shot-video/synthesize-dialogue-audio");
  assert.ok(ttsReq);
  assert.deepEqual(ttsReq.body.linesOverride, [
    { delivery: "豪爽热情加倍", stylePrompt: "豪爽热情加倍", voice: "白桦" }
  ]);
  assert.match(app.elements.shotVideoTtsStatus.textContent, /已带上 1 句语气提示/u);
});

test("MiniMax 音色克隆遇 2039 (voice_id 重复) 自动复用同摘要音色并缓存，非 2039 仍 fail closed", async (t) => {
  clearMiniMaxClonedVoiceCache();
  t.after(() => clearMiniMaxClonedVoiceCache());

  const wavSample = createPcmWavBuffer(12);
  const wavOut = createPcmWavBuffer(1.5);
  const calls = { upload: 0, clone: 0, t2a: [] };
  let cloneReplyStatus = 2039;

  const base = await listen(t, async (req, res) => {
    const raw = await readBody(req);
    if (req.url === "/v1/files/upload") {
      calls.upload += 1;
      return sendJson(res, { file: { file_id: `file-${calls.upload}` } });
    }
    if (req.url === "/v1/voice_clone") {
      calls.clone += 1;
      if (cloneReplyStatus !== 0) {
        return sendJson(res, { base_resp: { status_code: cloneReplyStatus, status_msg: cloneReplyStatus === 2039 ? "voice id duplicate" : "invalid arg" } });
      }
      return sendJson(res, { base_resp: { status_code: 0, status_msg: "success" } });
    }
    if (req.url === "/v1/t2a_v2") {
      const body = JSON.parse(raw.toString("utf8"));
      calls.t2a.push(body);
      return sendJson(res, { base_resp: { status_code: 0, status_msg: "success" }, data: { audio: wavOut.toString("hex") } });
    }
    sendJson(res, {}, 404);
  });

  const sampleDataUrl = `data:audio/wav;base64,${wavSample.toString("base64")}`;
  const env = { MINIMAX_API_KEY: "vc-key", MINIMAX_BASE_URL: base };

  // 1) /v1/voice_clone 返回 2039：直接复用 mimo_vc_<digest> 并成功合成
  const first = await synthesizeSpeechSegment({
    provider: "MiniMax",
    text: "你好世界。",
    useVoiceClone: true,
    referenceAudioDataUrl: sampleDataUrl,
    sampleDurationSeconds: 12,
    env
  });
  assert.equal(first.clonedVoiceUsed, true);
  assert.match(first.voiceId, /^mimo_vc_[0-9a-f]{16}$/u);
  assert.equal(calls.upload, 1);
  assert.equal(calls.clone, 1);
  assert.equal(calls.t2a.length, 1);
  assert.equal(calls.t2a[0].voice_setting.voice_id, first.voiceId);

  // 2) 第二次使用同一份样音：直接命中内存缓存，不再重复 upload / voice_clone
  const second = await synthesizeSpeechSegment({
    provider: "MiniMax",
    text: "第二句。",
    useVoiceClone: true,
    referenceAudioDataUrl: sampleDataUrl,
    sampleDurationSeconds: 12,
    env
  });
  assert.equal(second.voiceId, first.voiceId);
  assert.equal(calls.upload, 1);
  assert.equal(calls.clone, 1);
  assert.equal(calls.t2a.length, 2);

  // 3) 非 2039 错误码（如 2013）必须继续 fail closed
  clearMiniMaxClonedVoiceCache();
  cloneReplyStatus = 2013;
  await assert.rejects(() => synthesizeSpeechSegment({
    provider: "MiniMax",
    text: "失败测试。",
    useVoiceClone: true,
    referenceAudioDataUrl: sampleDataUrl,
    sampleDurationSeconds: 12,
    env
  }), (error) => error instanceof ShotDialogueTtsError && error.code === "TTS_VOICE_CLONE_FAILED" && /2013/u.test(error.message));
});
