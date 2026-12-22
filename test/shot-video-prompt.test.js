import test from "node:test";
import assert from "node:assert/strict";
import { WorkflowService } from "../src/workflow.js";
import { NO_BACKGROUND_MUSIC_SENTENCE } from "../src/validation.js";
import { isGoogleVideoPromptTarget, shotPrompt, shotPromptFinalReviewPrompt, shotPromptRetryPrompt, storyboardPrompt, storyboardPromptWithLockedDialogue, storyboardRetryPrompt } from "../src/storyboard-prompts.js";
import { storyboardReviewPrompt } from "../src/storyboard-review.js";
import { shotVideoPromptViolations, singleShotPromptInput } from "../src/storyboard-workflow.js";
import { storyboardShotCharacterNames } from "../public/storyboard-plan.js";
import { missingShotCharacterReferenceNames, shotRelatedCharacterReferences } from "../public/shot-reference-images.js";
import { promptImageRole } from "../public/shot-prompt-images.js";

// 4.0 单镜视频提示词按 ai-video-prompt 的写法组织（2026-10-12）。写法本身是提示词约束，
// 这里锁的是能确定性判定的部分：两条新判据（出镜角色名、素材编号）、单镜专用的重试、
// 演示稿与真实判据一致，以及「出镜角色名」与生成视频时挑参考图是同一个口径。

const TARGET = { provider: "Seedance", model: "doubao-seedance-2-0-260128" };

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
  const input = { ...source, ...upstream, variant, fullStory, animationPlanVersion: "4.0", targetAspectRatio: "16:9", backgroundMusicEnabled: false, ...extra };
  const plan = await workflow.createAnimationPlan(input);
  return { workflow, plan };
}

function beat(fields = {}) {
  return { startSeconds: 0, endSeconds: 3, sourceSceneIds: ["S1"], location: "院子", characters: [], framing: "中景",
    camera: "固定机位", visibleAction: "", dialogue: [], soundDesign: "", ...fields };
}

function line(speaker, text, source = "onscreen") {
  return { speaker, text, source, timing: "" };
}

const codesOf = (videoPrompt, projected) => shotVideoPromptViolations({ videoPrompt }, projected).map((issue) => issue.code);

test("各单镜写稿模板只描写已设计的可见路线，保留画外去向与时间省略", async () => {
  const { plan } = await storyboardFixture();
  for (const provider of ["LibTV", "Veo", "LocalH3"]) {
    const input = singleShotPromptInput(plan, plan.shotPlan[0].shotId, { provider });
    const prompt = shotPrompt(input);
    assert.match(prompt, /本拍取景里可见的空间交界/);
    assert.match(prompt, /出口在画外或中间经过已省略时，保留这个省略/);
    assert.match(prompt, /有相应动作声时，按本拍 soundDesign/);
  }
});

test("同一动作跨机位接拍时，普通与锁台词分镜、三类单镜写稿都交代切点两侧和接触反应", async () => {
  const { plan } = await storyboardFixture();
  const designInput = { durationWindow: { min: 51, max: 69 }, targetDurationSeconds: 60, targetAspectRatio: "16:9", fullStory: {} };
  const designs = [storyboardPrompt(designInput), storyboardPromptWithLockedDialogue(designInput)];
  const shots = ["LibTV", "Veo", "LocalH3"].map(provider =>
    shotPrompt(singleShotPromptInput(plan, plan.shotPlan[1].shotId, { provider })));
  for (const prompt of [...designs, ...shots]) {
    const line = prompt.split("\n").find(row => row.includes("同一个动作跨镜接拍时"));
    assert.ok(line, "换机位也可以接同一个动作");
    assert.match(line, /切出.*动作做到哪一步/);
    assert.match(line, /新机位.*画面哪一侧.*朝哪里接着动/);
    assert.match(line, /接触的同一拍.*哪里.*怎样变/);
    assert.match(line, /延迟.*画外.*直接切到结果/);
  }
  for (const prompt of designs) assert.match(prompt, /continuityOut.*transitionIn.*首拍/);
  for (const prompt of shots) assert.match(prompt, /只写本镜拍到的这一段/);
});

test("分镜设计、审阅与三类单镜写稿都锁定核心道具正向状态、光源门窗开关与近景/回切空间轴线", async () => {
  const { plan } = await storyboardFixture();
  const designInput = { durationWindow: { min: 51, max: 69 }, targetDurationSeconds: 60, targetAspectRatio: "16:9", fullStory: {} };
  const designs = [storyboardPrompt(designInput), storyboardPromptWithLockedDialogue(designInput)];
  const shots = ["LibTV", "Veo", "LocalH3"].map(provider =>
    shotPrompt(singleShotPromptInput(plan, plan.shotPlan[1].shotId, { provider })));
  for (const prompt of [...designs, ...shots]) {
    assert.match(prompt, /沿用 visualDesign\.props 中的固定配件与外观，状态用正向视觉词写明/);
    assert.match(prompt, /当前时段尚未亮起的光源或尚未打开的门窗，写明处于熄灭\/关闭状态、不发光/);
    assert.match(prompt, /即使背景浅景深虚化，也用半句锚定虚化背景的左右方位与主光来向/);
    assert.match(prompt, /回切本场主全景或同机位时，承接该机位已确立的人物左中右站位、朝向、姿态与道具摆放/);
  }
  for (const prompt of designs) {
    assert.match(prompt, /continuityOut[\s\S]*画面左中右方位、朝向、姿态、摆放及满空或开关状态/);
  }
  const review = storyboardReviewPrompt({ input: designInput, plan });
  assert.match(review, /关键道具外观\/满空\/摆放姿态、光源与门窗的开关状态/);
  assert.match(review, /回切同机位或切近景\/特写时的人物左中右站位、朝向与背景主光方位/);
});

test("带 tailFrameSource 的画布节点识别为 continuity，且三类单镜写稿都带看尾帧第0秒起步指引", async () => {
  assert.equal(promptImageRole({ asset: { tailFrameSource: { shotId: "A01" } } }), "continuity");
  assert.equal(promptImageRole({ asset: { name: "普通图.png" } }), "image");
  const { plan } = await storyboardFixture();
  for (const provider of ["LibTV", "Veo", "LocalH3"]) {
    const prompt = shotPrompt(singleShotPromptInput(plan, plan.shotPlan[1].shotId, { provider }), { referenceRoles: ["continuity", "character"] });
    assert.match(prompt, /「上一镜尾帧」展示的是上一镜实际生成的结尾画面/);
    assert.match(prompt, /写本镜第0秒以及每个尾帧人物\/道具在本场首次接续出现的那一拍时/);
    assert.match(prompt, /先写明尾帧里的初始姿态与原本朝向，再写转头或推进动作/);
    assert.match(prompt, /若尾帧中道具的可见形态与分镜非核心静态描写有细微出入/);
  }
});

function scriptedClient(workflow, responses) {
  const requests = [];
  workflow.clients.MiMo = { async requestCompletion(request) {
    requests.push(request);
    const next = responses[requests.length - 1];
    if (next === undefined) throw new Error(`第 ${requests.length} 次调用没有预置响应——预算被超用了`);
    if (next === "__TRUNCATED__") return { parsed: undefined, content: "{\"videoPrompt\":", finishReason: "length", requestId: "", usage: null, raw: "" };
    return { parsed: next, content: JSON.stringify(next), finishReason: "stop", requestId: "", usage: null, raw: JSON.stringify(next) };
  } };
  workflow.stageDefaults.animationPlan = { provider: "MiMo", model: "test" };
  return requests;
}

// 找一镜同时有出镜角色和台词，才能同时检验两条判据。
function shotWithDialogueAndCharacters(plan) {
  const shot = plan.shotPlan.find((entry) => entry.beats.some((row) => row.dialogue.length) && entry.beats.some((row) => row.characters.length));
  assert.ok(shot, "演示分镜里应有一镜同时有出镜角色和台词");
  return shot;
}

// ---- 判据 ----

test("出镜角色名：按全部 beat 的并集逐个要求、缺几个报几条；画外说话者不要求", () => {
  const projected = { backgroundMusicMode: "none", shot: { beats: [
    beat({ characters: ["小白子", "大白鹅"], dialogue: [line("大白鹅", "嘎")] }),
    beat({ startSeconds: 3, endSeconds: 6, characters: ["小鲸鱼", "小白子"], dialogue: [line("奶奶", "吃饭咯", "offscreen")] })
  ] } };
  assert.deepEqual(storyboardShotCharacterNames(projected.shot), ["小白子", "大白鹅", "小鲸鱼"]);
  const full = `小白子站在画面左边，大白鹅在右边叫：“嘎”。小鲸鱼从左边跑进来。画面外传来声音：“吃饭咯”。${NO_BACKGROUND_MUSIC_SENTENCE}`;
  assert.deepEqual(codesOf(full, projected), [], "奶奶只在画外发声，不要求写出名字");
  const issues = shotVideoPromptViolations({ videoPrompt: full.replaceAll("小白子", "她").replaceAll("小鲸鱼", "她") }, projected);
  assert.deepEqual(issues.map((issue) => issue.code), ["SHOT_PROMPT_CHARACTER_NAME_MISSING", "SHOT_PROMPT_CHARACTER_NAME_MISSING"]);
  assert.match(issues[0].reason, /「小白子」/u);
  assert.match(issues[1].reason, /「小鲸鱼」/u);
  assert.ok(issues.every((issue) => issue.path === "/videoPrompt"));
});

test("素材编号：@图片、参考图N、图片N、<Subject N> 一律拒，普通的「图片」「视频」不拒", () => {
  const projected = { backgroundMusicMode: "allowed", shot: { beats: [beat({ characters: ["阿岚"] })] } };
  for (const token of ["@图片1", "@ 视频", "@音频2", "参考图2", "参考视频1", "图片3", "<Subject 1>", "<Picture 2>"]) {
    assert.deepEqual(codesOf(`阿岚站在门口，${token}。`, projected), ["SHOT_PROMPT_UNBOUND_REFERENCE_TOKEN"], token);
  }
  for (const plain of ["墙上贴着一张图片", "电视里在放视频", "参考上一镜的位置", "阿岚看了一眼图片"]) {
    assert.deepEqual(codesOf(`阿岚站在门口，${plain}。`, projected), [], plain);
  }
  const [issue] = shotVideoPromptViolations({ videoPrompt: "阿岚看向@图片1，又看向@图片1和参考图2。" }, projected);
  assert.match(issue.reason, /@图片1、参考图2/u, "同一个编号只列一次");
});

test("素材编号：台词原话、画风、角色名本身含编号写法时照写能过，写稿自己写的编号照样拒", () => {
  const projected = { backgroundMusicMode: "none", artStyle: "参考图1那种水彩",
    shot: { beats: [beat({ characters: ["阿岚", "图片7号"], dialogue: [line("阿岚", "快看图片 3！"), line("奶奶", "我@视频你了", "offscreen")] })] } };
  const full = `画风：参考图1那种水彩。阿岚和图片7号站在门口。阿岚说：“快看图片 3！”画面外传来奶奶的声音：“我@视频你了”${NO_BACKGROUND_MUSIC_SENTENCE}`;
  assert.deepEqual(codesOf(full, projected), [], "必须逐字写出的分镜内容不算素材编号，否则两条判据互相矛盾、永远过不了");
  assert.deepEqual(codesOf(full.replace("“快看图片 3！”", "一句话"), projected), ["SHOT_PROMPT_DIALOGUE_MISSING"]);
  const [issue] = shotVideoPromptViolations({ videoPrompt: full.replace("站在门口", "站在参考图1里，看向@图片2") }, projected);
  assert.equal(issue.code, "SHOT_PROMPT_UNBOUND_REFERENCE_TOKEN");
  assert.match(issue.reason, /素材编号：参考图1、@图片2——/u, "只遮逐字片段本身，写稿另写的编号照样报出");
});

test("新判据排在原有四条之后：已经不合格的提示词，报出的第一条诊断不变", () => {
  const projected = { backgroundMusicMode: "none", artStyle: "二维日系动画",
    shot: { beats: [beat({ characters: ["阿岚"], dialogue: [line("阿岚", "我现在去。")] })] } };
  assert.deepEqual(codesOf("她说了句话，参考图1。", projected), [
    "SHOT_PROMPT_DIALOGUE_MISSING", "SHOT_PROMPT_BACKGROUND_MUSIC_SENTENCE", "SHOT_PROMPT_ART_STYLE_MISSING",
    "SHOT_PROMPT_CHARACTER_NAME_MISSING", "SHOT_PROMPT_UNBOUND_REFERENCE_TOKEN"
  ]);
});

// ---- 写稿提示词与重试提示词 ----

test("写稿提示词：开头一句不变，写明切镜头与镜头不切换两种写法、素材清单由系统加；空分镜也能生成", () => {
  const text = shotPrompt({ shot: {}, visualDesign: {}, characterReferences: [], targetAspectRatio: "16:9", visualStyle: "动画",
    characterExpressionRules: "", backgroundMusicMode: "none", target: TARGET });
  assert.ok(text.startsWith("你是单镜视频提示词撰写者。"));
  for (const phrase of ["在第N秒的地方，切镜头，", "第N秒起，镜头不切换，", "素材清单", "不写 @图片/@视频/@音频、参考图N 之类的素材编号",
    "画面位置", "朝向", "不用他、她、它、其指代", "保持原位和姿势", "全片无背景音乐，只保留现场环境声与动作声。",
    "分镜没写位置的角色只写名字和在做什么，不补位置，也不补行进方向", "不是前景、后景", "从上一拍的构图直接开始的连续运镜",
    "不写“切镜头”或“镜头不切换”", "站位写这一 beat 开始时的样子", "把结束时的位置写在开头，视频模型会让角色一开始就待在终点"]) {
    assert.ok(text.includes(phrase), phrase);
  }
  assert.equal(text.includes("画风："), false, "没有画风时不出现画风规则");
});

// 2026-10-19：分镜把角色人声写进 soundDesign，空镜 beat 没有角色；写稿要把人声点名写出来，空镜不补人。
test("写稿提示词：soundDesign 里的角色人声点名写出，空镜不补人物，无配乐时人声照常保留", () => {
  const text = shotPrompt({ shot: {}, visualDesign: {}, characterReferences: [], targetAspectRatio: "16:9", visualStyle: "动画",
    characterExpressionRules: "", backgroundMusicMode: "none", target: TARGET });
  for (const phrase of ["soundDesign 里点名了角色的人声", "写成“[登记名]发出……”", "把叫声原样放进中文双引号",
    "画面里没有角色的 beat（空镜）只写景物、光线和声音，不补人物", "（对白和角色人声照常保留）"]) {
    assert.ok(text.includes(phrase), phrase);
  }
});

// 2026-10-20：分镜按全集写法会写「无人声」的 beat、与前面同一构图的重复镜头和背景换图案这类画面效果，写稿照写、不补人声。
test("写稿提示词：写明无人声的 beat 不补人声，同一构图照那一镜写，画面效果照 visibleAction 写", () => {
  const text = shotPrompt({ shot: {}, visualDesign: {}, characterReferences: [], targetAspectRatio: "16:9", visualStyle: "动画",
    characterExpressionRules: "", backgroundMusicMode: "none", target: TARGET });
  for (const phrase of ["soundDesign 写了「无人声」的 beat，不写任何角色人声", "camera 写了与前面某个片段的镜头同一构图的，照那一镜的景别与机位写",
    "背景换成角色的图案、头顶冒出符号、溶镜这类画面效果，照 visibleAction 写"]) {
    assert.ok(text.includes(phrase), phrase);
  }
});

test("重试提示词：单镜写稿用自己的那份——列出全部诊断、只翻译不改分镜；截断另走一支；没有诊断退回原文", () => {
  const details = [
    { path: "/videoPrompt", code: "SHOT_PROMPT_DIALOGUE_MISSING", reason: "单镜提示词未逐字保留对白：嘎" },
    { path: "/videoPrompt", code: "SHOT_PROMPT_CHARACTER_NAME_MISSING", reason: "单镜提示词没有写出出镜角色的登记名「小白子」" }
  ];
  const body = shotPromptRetryPrompt({ originalPrompt: "原文", details });
  assert.ok(body.startsWith("原文"));
  assert.match(body, /- \/videoPrompt 单镜提示词未逐字保留对白：嘎（SHOT_PROMPT_DIALOGUE_MISSING）/u);
  assert.match(body, /- \/videoPrompt 单镜提示词没有写出出镜角色的登记名「小白子」（SHOT_PROMPT_CHARACTER_NAME_MISSING）/u);
  assert.ok(body.includes("这一步只是翻译分镜"));
  assert.equal(body.includes("片段怎么分"), false);
  const truncated = shotPromptRetryPrompt({ originalPrompt: "原文", truncated: true });
  assert.match(truncated, /因为太长被截断/u);
  assert.ok(truncated.includes("台词原话与角色名一个都不能少"));
  assert.equal(shotPromptRetryPrompt({ originalPrompt: "原文", details: [] }), "原文");
  // 诊断行格式只有一份：分镜各阶段的重试逐字照旧。
  assert.match(storyboardRetryPrompt({ originalPrompt: "原文", details }), /- \/videoPrompt 单镜提示词未逐字保留对白：嘎（SHOT_PROMPT_DIALOGUE_MISSING）/u);
});

// ---- 真实调用路径 ----

test("真实调用：同时漏写台词和角色名时，一次重试里两条都列出，第二次补齐就通过", async () => {
  const { workflow, plan } = await storyboardFixture({ artStyle: "二维日系动画" });
  const { shotId } = shotWithDialogueAndCharacters(plan);
  const projected = singleShotPromptInput(plan, shotId, TARGET);
  const names = storyboardShotCharacterNames(projected.shot);
  const lines = projected.shot.beats.flatMap((row) => row.dialogue.map((entry) => entry.text));
  const fixed = `画风：二维日系动画。${names.join("、")}。${lines.join("；")}${NO_BACKGROUND_MUSIC_SENTENCE}`;
  const requests = scriptedClient(workflow, [{ videoPrompt: `画风：二维日系动画。画面里一个人也没写。${NO_BACKGROUND_MUSIC_SENTENCE}` }, { videoPrompt: fixed }]);
  const result = await workflow.createShotVideoPrompt({ plan, shotId, planDigest: "digest", target: TARGET });
  assert.equal(requests.length, 2);
  assert.match(requests[1].prompt, /SHOT_PROMPT_DIALOGUE_MISSING/u);
  assert.match(requests[1].prompt, /SHOT_PROMPT_CHARACTER_NAME_MISSING/u);
  assert.ok(requests[1].prompt.includes("这一步只是翻译分镜"));
  assert.equal(result.videoPrompt, fixed);
});

test("真实调用：两次都没过就失败，恰好 2 次调用，两次的诊断都在", async () => {
  const { workflow, plan } = await storyboardFixture({ artStyle: "二维日系动画" });
  const { shotId } = shotWithDialogueAndCharacters(plan);
  const bad = { videoPrompt: `画风：二维日系动画。@图片1 站着。${NO_BACKGROUND_MUSIC_SENTENCE}` };
  const requests = scriptedClient(workflow, [bad, bad]);
  const error = await workflow.createShotVideoPrompt({ plan, shotId, planDigest: "digest", target: TARGET }).then(() => null, (err) => err);
  assert.ok(error, "两次都没过必须失败");
  assert.equal(requests.length, 2);
  const diagnostics = error.diagnostics || [];
  assert.deepEqual([...new Set(diagnostics.map((detail) => detail.metadata?.attempt))], [1, 2]);
  for (const code of ["SHOT_PROMPT_CHARACTER_NAME_MISSING", "SHOT_PROMPT_UNBOUND_REFERENCE_TOKEN"]) {
    assert.deepEqual(diagnostics.filter((detail) => detail.code === code).map((detail) => detail.metadata?.attempt).filter((n, i, all) => all.indexOf(n) === i), [1, 2], code);
  }
});

test("真实调用：输出被截断时走单镜自己的截断分支", async () => {
  const { workflow, plan } = await storyboardFixture();
  const { shotId } = shotWithDialogueAndCharacters(plan);
  const projected = singleShotPromptInput(plan, shotId, TARGET);
  const fixed = `${storyboardShotCharacterNames(projected.shot).join("、")}。${projected.shot.beats.flatMap((row) => row.dialogue.map((entry) => entry.text)).join("；")}${NO_BACKGROUND_MUSIC_SENTENCE}`;
  const requests = scriptedClient(workflow, ["__TRUNCATED__", { videoPrompt: fixed }]);
  const result = await workflow.createShotVideoPrompt({ plan, shotId, planDigest: "digest", target: TARGET });
  assert.equal(requests.length, 2);
  assert.match(requests[1].prompt, /因为太长被截断/u);
  assert.ok(requests[1].prompt.includes("台词原话与角色名一个都不能少"));
  assert.doesNotMatch(requests[1].prompt, /确定性校验拦下/u);
  assert.equal(result.videoPrompt, fixed);
});

// ---- 演示模式与一致性 ----

test("演示模式：每一镜都过同一份判据（有无画风、开关配乐四种组合）", async () => {
  for (const extra of [{}, { artStyle: "二维日系动画" }, { backgroundMusicEnabled: true }, { artStyle: "二维日系动画", backgroundMusicEnabled: true }]) {
    const { workflow, plan } = await storyboardFixture(extra);
    for (const { shotId } of plan.shotPlan) {
      const demo = await workflow.createShotVideoPrompt({ plan, shotId, planDigest: "digest", target: TARGET });
      assert.deepEqual(shotVideoPromptViolations({ videoPrompt: demo.videoPrompt }, singleShotPromptInput(plan, shotId, TARGET)), [], `${JSON.stringify(extra)} ${shotId}`);
    }
  }
  const { workflow, plan } = await storyboardFixture({ artStyle: "二维日系动画" });
  const first = await workflow.createShotVideoPrompt({ plan, shotId: plan.shotPlan[0].shotId, planDigest: "digest", target: TARGET });
  // 一句话修改按「找到唯一一段原文」改：演示稿里这两段各出现一次，测试夹具才找得到。
  assert.equal(first.videoPrompt.split("固定机位").length - 1, plan.shotPlan[0].beats.length);
  assert.equal(first.videoPrompt.split("二维日系动画").length - 1, 1);
  assert.ok(first.videoPrompt.startsWith("画风：二维日系动画。"));
});

test("出镜角色名与挑参考图是同一个口径：4.0 分镜按这组名字挑角色参考图", async () => {
  const shot = { beats: [beat({ characters: ["甲"] }), beat({ startSeconds: 3, endSeconds: 6, characters: ["乙", "甲"] })] };
  const references = ["甲", "乙", "丙"].map((characterName) => ({ characterName }));
  assert.deepEqual(storyboardShotCharacterNames(shot), ["甲", "乙"]);
  assert.deepEqual(shotRelatedCharacterReferences(shot, references).map((row) => row.characterName), ["甲", "乙"]);

  const { plan } = await storyboardFixture();
  const withImages = plan.characterReferencePrompts.map((row) => ({ ...row, referenceImageDataUrl: "data:image/png;base64,AA==" }));
  for (const entry of plan.shotPlan) {
    const picked = shotRelatedCharacterReferences(entry, withImages).map((row) => row.characterName);
    const named = storyboardShotCharacterNames(entry).filter((name) => withImages.some((row) => row.characterName === name));
    assert.deepEqual(new Set(picked), new Set(named), entry.shotId);
  }
});

test("缺失人物参考图检测：按出场顺序报出未绑图角色，已绑图或空白过滤准确，非 4.0 镜头报错", () => {
  const shot = { beats: [beat({ characters: ["小白子", "摊主大叔"] }), beat({ startSeconds: 3, endSeconds: 6, characters: ["小鲸鱼", "摊主大叔"] })] };
  const refs = [
    { characterName: "小白子", referenceImageDataUrl: "data:image/png;base64,AA==" },
    { characterName: "摊主大叔", referenceImageDataUrl: "   " }
  ];
  assert.deepEqual(missingShotCharacterReferenceNames(shot, refs), ["摊主大叔", "小鲸鱼"]);
  assert.deepEqual(missingShotCharacterReferenceNames(shot, [
    { characterName: "小白子", referenceImageDataUrl: "data:image/png;base64,AA==" },
    { characterName: "摊主大叔", referenceImageDataUrl: "data:image/png;base64,BB==" },
    { characterName: "小鲸鱼", referenceImageDataUrl: "data:image/jpeg;base64,CC==" }
  ]), []);
  assert.throws(() => missingShotCharacterReferenceNames({}, refs), /4\.0/u);
});

// ---- Google 视频模型（GeminiOmni / Veo）提示词分支 ----

test("isGoogleVideoPromptTarget 精确匹配 GeminiOmni 与 Veo，不影响其余供应商", () => {
  for (const target of [
    { provider: "GeminiOmni" },
    { provider: "Veo" },
    { provider: "geminiomni" },
    { provider: "veo" }
  ]) {
    assert.equal(isGoogleVideoPromptTarget(target), true, JSON.stringify(target));
  }
  for (const target of [
    { provider: "Seedance" },
    { provider: "MiniMax" },
    { provider: "LocalH3" },
    { provider: "MetaAI" },
    null,
    undefined,
    {}
  ]) {
    assert.equal(isGoogleVideoPromptTarget(target), false, JSON.stringify(target));
  }
});

test("Google 视频提示词分支：GeminiOmni 与 Veo 使用时间戳/冒号台词/正向道具规则，Seedance 与 MiniMax 原文不变", () => {
  const base = {
    shot: {}, visualDesign: {}, characterReferences: [],
    targetAspectRatio: "16:9", visualStyle: "动画",
    characterExpressionRules: "", backgroundMusicMode: "none"
  };
  for (const target of [
    { provider: "GeminiOmni", model: "gemini-omni-1.2-flash" },
    { provider: "Veo", model: "veo-3.1-generate-001" }
  ]) {
    const text = shotPrompt({ ...base, target });
    assert.ok(text.startsWith("你是单镜视频提示词撰写者。"), target.provider);
    for (const phrase of [
      "[0秒-M秒] 镜头1",
      "切镜头到镜头K",
      "画面干净，绝无字幕、文字或对话框",
      "冒号引导句式且不加双引号",
      "绝不再用引号重复台词文本",
      "不要拿某道具",
      "道路/通道走向与机位解耦",
      "推拉受力与朝向",
      "全片无背景音乐，只保留现场环境声与动作声。"
    ]) {
      assert.ok(text.includes(phrase), `${target.provider}: ${phrase}`);
    }
    assert.equal(text.includes("在第N秒的地方，切镜头，"), false, target.provider);
    assert.equal(text.includes("画风："), false, `${target.provider}: 无画风时不出现画风规则`);

    const withArtStyle = shotPrompt({ ...base, artStyle: "日系 2.5D 暖色系动画", target });
    assert.ok(withArtStyle.includes("提示词里必须逐字写出「日系 2.5D 暖色系动画」"), target.provider);
  }

  for (const target of [
    { provider: "Seedance", model: "doubao-seedance-2-0-260128" },
    { provider: "MetaAI", model: "meta-ai-web-video" }
  ]) {
    const text = shotPrompt({ ...base, target });
    assert.ok(text.includes("在第N秒的地方，切镜头，"), target.provider);
    assert.equal(text.includes("冒号引导句式且不加双引号"), false, target.provider);
    assert.equal(text.includes("[0秒-M秒]"), false, target.provider);
  }
  for (const target of [
    { provider: "MiniMax", model: "MiniMax-H3" },
    { provider: "LocalH3", model: "minimax_h3_ref2va_pruned_int8_convrot" }
  ]) {
    const text = shotPrompt({ ...base, target });
    assert.ok(text.includes("integrated_multimodal_description:"), target.provider);
    assert.ok(text.includes("overall_soundscape:"), target.provider);
    assert.ok(text.includes("non_diegetic_music: N/A"), target.provider);
    assert.equal(text.includes("在第N秒的地方，切镜头，"), false, target.provider);
  }
});

test("createShotVideoPrompt 针对 GeminiOmni 与 Veo 送出专属提示词，仍共用同一套确定性判据与诊断重试", async () => {
  for (const target of [
    { provider: "GeminiOmni", model: "gemini-omni-1.2-flash" },
    { provider: "Veo", model: "veo-3.1-generate-001" }
  ]) {
    // 演示模式照常通过判据并记录目标供应商
    const demoFlow = await storyboardFixture({ artStyle: "二维日系动画" });
    const { shotId } = shotWithDialogueAndCharacters(demoFlow.plan);
    const demoResult = await demoFlow.workflow.createShotVideoPrompt({
      plan: demoFlow.plan, shotId, planDigest: "digest", target
    });
    assert.deepEqual(demoResult.target, target);
    assert.deepEqual(
      shotVideoPromptViolations({ videoPrompt: demoResult.videoPrompt }, singleShotPromptInput(demoFlow.plan, shotId, target)),
      []
    );

    // 真实调用路径：第一次违规带诊断重试，第二次写正通过
    const liveFlow = await storyboardFixture({ artStyle: "二维日系动画" });
    const projected = singleShotPromptInput(liveFlow.plan, shotId, target);
    const names = storyboardShotCharacterNames(projected.shot);
    const lines = projected.shot.beats.flatMap((row) => row.dialogue.map((entry) => entry.text));
    const goodPrompt = `画风：二维日系动画，画面干净，绝无字幕、文字或对话框。\n[0秒-5秒] 镜头1（中景，固定机位）：${names.join("、")}在场，说话：${lines.join("；")}。\n${NO_BACKGROUND_MUSIC_SENTENCE}`;
    const requests = scriptedClient(liveFlow.workflow, [
      { videoPrompt: `画风：二维日系动画。第1张图 漏了台词。${NO_BACKGROUND_MUSIC_SENTENCE}` },
      { videoPrompt: goodPrompt }
    ]);
    const liveResult = await liveFlow.workflow.createShotVideoPrompt({
      plan: liveFlow.plan, shotId, planDigest: "digest", target
    });
    assert.equal(requests.length, 2, target.provider);
    assert.ok(requests[0].prompt.includes("冒号引导句式且不加双引号"), target.provider);
    assert.match(requests[1].prompt, /SHOT_PROMPT_DIALOGUE_MISSING/u);
    assert.match(requests[1].prompt, /SHOT_PROMPT_CHARACTER_NAME_MISSING/u);
    assert.equal(liveResult.videoPrompt, goodPrompt);
  }
});

test("看图起草将画布连线对应的参考图发给写稿模型，带图重试并保留分镜约束", async () => {
  const { connectedPromptImages, promptImagesDigest, samePromptImages } = await import("../public/shot-prompt-images.js");
  const { workflow, plan } = await storyboardFixture();
  const { shotId } = shotWithDialogueAndCharacters(plan);
  const input = {plan, shotId, planDigest:"fixture", target:TARGET};
  const projected = singleShotPromptInput(plan,shotId,TARGET);
  const originalBeat = projected.shot.beats[0];
  const originalCamera = "切至地毯高度低机位，固定。";
  originalBeat.camera = originalCamera;
  originalBeat.framing = "贴地中景，" + originalBeat.characters[0] + "从画面右侧入画，背景为落地窗。";
  const cameraPrompt = shotPrompt(projected,{referenceRoles:["view"]});
  assert.ok(cameraPrompt.includes(JSON.stringify({cutAndMotion:["切至","固定"],shotSizes:["中景"],actorPositions:[originalBeat.characters[0] + "从画面右侧入画"]})));
  assert.ok(!cameraPrompt.includes(originalCamera));
  assert.ok(shotPrompt(projected,{referenceRoles:["character"]}).includes(originalCamera));
  assert.ok(cameraPrompt.includes('"camera":"以选定取景图的摄影机高度'));
  assert.ok(!shotPrompt(projected,{referenceRoles:["character"]}).includes("storyboardEditingNotes"));
  assert.doesNotMatch(cameraPrompt, /明确标作站位参考/);
  assert.equal(originalBeat.camera,originalCamera);
  const {videoPrompt} = await workflow.createShotVideoPrompt(input);
  const attach = (id, fields) => ({type:"image", id, home:shotId, targets:new Set([shotId]), ...fields});
  const uri = n => "data:image/jpeg;base64,/9j/" + n;
  const refs = [
    attach("native",{slot:{type:"角色",name:"阿岚"},slotImage:uri("AQ==")}),
    attach("pano",{asset:{name:"客厅",projection:"equirectangular",dataUrl:uri("Ag==")}}),
    attach("view",{home:"A07",asset:{name:"A07-全景视角.png",dataUrl:uri("Aw==")}}),
    attach("blocking",{asset:{name:"两人站位参考.jpg",dataUrl:uri("Bg==")}}),
    attach("unlinked",{targets:new Set(["A99"]),asset:{dataUrl:uri("BA==")}}),
    attach("removed",{removed:true,asset:{dataUrl:uri("BQ==")}}),
    attach("pending",{type:"image"}), attach("text",{type:"text",text:"草稿"})
  ];
  const images = connectedPromptImages(new Map(refs.map(n=>[n.id,n])),shotId);
  assert.deepEqual(images.map(i=>i.role),["character","panorama","view","image"]);
  assert.ok(!samePromptImages(images,images.slice(1)));
  const referenceImages = images.map(({role,name,url}) => ({role,name,dataUrl:url}));
  const referenceImagesDigest = await promptImagesDigest(referenceImages);
  assert.notEqual(referenceImagesDigest, await promptImagesDigest(referenceImages.map(i=>({...i,role:"image"}))));
  assert.notEqual(referenceImagesDigest, await promptImagesDigest(referenceImages.map(i=>({...i,dataUrl:uri("CA==")}))));
  assert.equal(await promptImagesDigest([]),"");
  await assert.rejects(workflow.createShotVideoPrompt({...input,referenceImages,referenceImagesDigest}), /支持图片输入/);
  const requests = scriptedClient(workflow,[{videoPrompt:"错稿"},{videoPrompt}]);
  const result = await workflow.createShotVideoPrompt({...input,referenceImages,referenceImagesDigest});
  assert.equal(requests.length,2);
  for (const request of requests) {
    assert.deepEqual(request.frames.map(f=>f.dataUrl),referenceImages.map(f=>f.dataUrl));
    assert.match(request.frames[1].label,/720°.*客厅/);
    assert.match(request.frames[2].label,/用户选定/);
    assert.match(request.frames[3].label,/参考图片.*两人站位参考/);
    assert.match(request.prompt,/站位参考.*相对位置和朝向.*反打时按新视线换算/);
    assert.match(request.prompt,/正常透视/);
    assert.match(request.prompt,/首次出镜及近景\/特写写出图上可见的头身比（头相对于身体的大小）/);
    assert.match(request.prompt,/视角决定摄影机高度、朝向/);
    assert.match(request.prompt,/窗台和下方墙面/);
    assert.ok(request.prompt.lastIndexOf("用户选定的视角决定") > request.prompt.indexOf("冻结输入："));
    assert.doesNotMatch(request.prompt,/你也看不到这些图/);
  }
  assert.equal(result.referenceImagesDigest,referenceImagesDigest);
  assert.ok(!JSON.stringify(result).includes("data:image"));
});

test("分镜与三类单镜写稿：闪回强视觉区分、正向舒展表情防反向皱眉、精简碎音效与气泡文字禁朗读", async () => {
  const { plan } = await storyboardFixture();
  const designInput = { durationWindow: { min: 51, max: 69 }, targetDurationSeconds: 60, targetAspectRatio: "16:9", fullStory: {} };
  const design = storyboardPrompt(designInput);
  assert.match(design, /第0秒由纯白画面快速淡入，全段蒙上柔和低饱和暖白柔焦薄雾滤镜与四角乳白晕影/u);
  assert.match(design, /每拍只留 1–2 个决定节奏的核心声音/u);
  assert.match(design, /木鱼急刹.*电子警报哔.*问号叮咚/u);
  assert.match(design, /禁止在人物身后硬叠漫画冲击放射线、速度线、集中线/u);
  assert.match(design, /头顶气泡头像、幻想框、照片、抱枕、海报或屏幕画面.*写进该 beat 的 characters/u);
  assert.match(design, /文字仅作画面图形显示、不朗读出声/u);

  for (const provider of ["LibTV", "Veo", "LocalH3"]) {
    const prompt = shotPrompt(singleShotPromptInput(plan, plan.shotPlan[0].shotId, { provider }));
    assert.match(prompt, /闪回|fades in quickly from soft white/u);
    assert.match(prompt, /正向视觉词|严格使用正向表情词/u);
    assert.match(prompt, /不朗读出声|never spoken aloud/u);
    assert.match(prompt, /0\.x 秒碎吸气/u);
    assert.match(prompt, /木鱼急刹.*电子警报哔/u);
    assert.match(prompt, /拟声词.*不加引号|拟声词严禁加引号/u);
    assert.match(prompt, /定格.*持续点头|持续点头.*多余人声|持续点头.*额外人声/u);
    assert.match(prompt, /性别与年龄感声线/u);
    assert.match(prompt, /成年男声|adult male voice/u);

    const withCharImg = shotPrompt(singleShotPromptInput(plan, plan.shotPlan[0].shotId, { provider }), { referenceRoles: ["character"] });
    assert.match(withCharImg, /明确覆盖并舍弃 characterReferences 或 visibleAction/u);
    assert.match(withCharImg, /原本架在头顶\/额前而露出双眼.*一律省略「墨镜」「护目镜」「眼镜」字样.*鼻梁上叠画第二副/u);

    const withLocImg = shotPrompt(singleShotPromptInput(plan, plan.shotPlan[0].shotId, { provider }), { referenceRoles: ["location"] });
    assert.match(withLocImg, /「场景参考」.*严禁把后墙窗\/门改写成侧墙.*旋转 90°/u);
    assert.match(withLocImg, /贴墙面\/窗墙摆放.*覆盖改写为角色站在图上真实存在的台前\/U型或L型内侧开阔地板上/u);
    assert.match(withLocImg, /明确指代并复用图上原位已有的那一件.*稳落在实心台面轮廓以内/u);
    assert.match(withLocImg, /最后一拍.*画框内.*可见.*(严禁把 continuityOut 里此刻位于画外的其他角色|不把画外角色或全屋总览硬塞进特写\/近景收尾)/u);
    assert.match(prompt, /全三维运动轨迹（起点→3D路径→接触→终态）.*横向左↔右、纵深前↔后\/由远及近、垂直上↔下/u);
  }
});

test("单镜提示词终审：自动/手动两步排雷、角色图与尾帧告警及硬校验拦截重试", async () => {
  const { workflow: demoFlow, plan } = await storyboardFixture();
  const { shotId } = shotWithDialogueAndCharacters(plan);
  const projected = singleShotPromptInput(plan, shotId, TARGET);
  const baseDraft = `${storyboardShotCharacterNames(projected.shot).join("、")}。${projected.shot.beats.flatMap((row) => row.dialogue.map((entry) => entry.text)).join("；")}不眯眼、不鼓腮帮子、不皱眉、不哭。“啵”地浮现气泡框。${NO_BACKGROUND_MUSIC_SENTENCE}`;

  // 1) 演示模式手动终审：自动修掉负向表情词与“啵”地浮现，并在硬切/新起场连尾帧时给出连线提醒
  const demoReviewed = await demoFlow.reviewShotVideoPrompt({
    plan, shotId, planDigest: "digest", target: TARGET, draftPrompt: baseDraft,
    referenceImages: [{ role: "continuity", name: "A01-尾帧.png", dataUrl: "data:image/jpeg;base64,/9j/AA==" }],
    referenceImagesDigest: "img-digest"
  });
  assert.equal(demoReviewed.initialVideoPrompt, baseDraft);
  assert.doesNotMatch(demoReviewed.videoPrompt, /不眯眼、不鼓腮帮子、不皱眉、不哭/u);
  assert.doesNotMatch(demoReviewed.videoPrompt, /“啵”地浮现/u);
  assert.match(demoReviewed.videoPrompt, /眼睛睁得圆圆亮晶晶/u);
  assert.equal(demoReviewed.finalReview.applied, true);
  assert.equal(demoReviewed.finalReview.checklist.length, 6);
  if (projected.shot.transitionIn?.type === "cut" || projected.shot.transitionIn?.type === "start") {
    assert.ok(demoReviewed.finalReview.connectionWarnings.length >= 1);
  }

  // 2) 真实模型链路：enableFinalReview=true 走「起草 → 终审」两步，且终审若漏角色名会被硬校验打回重试
  const { workflow: liveFlow } = await storyboardFixture();
  const validDraft = `${storyboardShotCharacterNames(projected.shot).join("、")}。${projected.shot.beats.flatMap((row) => row.dialogue.map((entry) => entry.text)).join("；")}3头身旧文案。${NO_BACKGROUND_MUSIC_SENTENCE}`;
  const validPolished = validDraft.replace("3头身旧文案", "2头身参考图对齐");
  const requests = scriptedClient(liveFlow, [
    { videoPrompt: validDraft },
    // 终审第 1 次故意漏掉角色名，验证硬校验会拦下并重试
    { auditChecklist: [{ dimension: "参考图视觉对齐", status: "fixed", detail: "改为2头身" }], connectionWarnings: [], videoPrompt: `坏稿${NO_BACKGROUND_MUSIC_SENTENCE}` },
    // 终审第 2 次合规通过并带出连线警告
    {
      auditChecklist: [
        { dimension: "参考图视觉对齐", status: "fixed", detail: "已按角色参考图将 3头身 改为 2头身" },
        { dimension: "尾帧连线与空间承接", status: "warning", detail: "建议先断开上一镜尾帧" }
      ],
      connectionWarnings: ["建议先断开上一镜尾帧再生成视频"],
      videoPrompt: validPolished
    }
  ]);
  const autoResult = await liveFlow.createShotVideoPrompt({
    plan, shotId, planDigest: "digest", target: TARGET, enableFinalReview: true,
    referenceImages: [
      { role: "character", name: "流萤", dataUrl: "data:image/jpeg;base64,/9j/AA==" },
      { role: "continuity", name: "A01-尾帧.png", dataUrl: "data:image/jpeg;base64,/9j/BB==" }
    ],
    referenceImagesDigest: "img-digest-2"
  });
  assert.equal(requests.length, 3);
  assert.match(requests[1].prompt, /终稿审稿导演/u);
  assert.match(requests[1].prompt, /6 条视频模型通用物理与视觉法则/u);
  assert.match(requests[1].prompt, /原位光洁无该物.*具体场景地标锚定/u);
  assert.match(requests[1].prompt, /头像、照片、抱枕或幻想形象却缺少其角色参考图/u);
  assert.match(requests[1].prompt, /性别与年龄感声线.*成年男声\/少女声\/幼童女声/u);
  assert.match(requests[1].prompt, /中间拍距下次切镜留 ≥0\.3–0\.4 秒缓冲/u);
  assert.match(requests[1].prompt, /≤1\.5 秒超短拍.*3–4 秒短拍.*匀出 0\.5–0\.8 秒/u);
  assert.match(requests[1].prompt, /绝不只挪后 0\.2 秒/u);
  assert.match(requests[1].prompt, /绝不同时叠戴两副眼部装备/u);
  assert.match(requests[1].prompt, /原本架在头顶\/额前露出双眼.*直接从正文中删去「墨镜」「护目镜」「眼镜」字样/u);
  assert.match(requests[1].prompt, /正面朝向镜头清晰正显/u);
  assert.match(requests[1].prompt, /清除 dialogue 之外用中文双引号“”编造的任何叹词或反应叫声/u);
  assert.match(requests[1].prompt, /画外声源严禁出现画框角落坐标或画外物体\/家电外形词.*纯声学方向与质感描写/u);
  assert.match(requests[1].prompt, /全三维轨迹体检.*横向（左↔右）、纵深（前↔后\/由远及近）、垂直（上↔下）还是斜向.*起拍初态（含门灯闭合\/熄灭态）→ 明确三维运动路径与经过参照物 → 接触受力 → 落点终态与附着物延续/u);
  assert.match(requests[1].prompt, /场景图与防串景.*防房间旋转 90°/u);
  assert.match(requests[1].prompt, /收尾只能概括最后一拍画框内实际可见的定格状态.*立刻删去画外内容/u);
  assert.match(requests[1].prompt, /用大白话点名实际画面差异并建议先断开/u);
  const noContinuityReviewPrompt = shotPromptFinalReviewPrompt(projected, validDraft, {
    referenceRoles: ["character", "location", "image"],
    referenceLabels: ["角色参考 · 流萤", "场景参考 · 星宝卧室", "参考图片 · A09-5.93s.png"]
  });
  assert.match(noContinuityReviewPrompt, /已拍到则不误报/u);
  assert.match(noContinuityReviewPrompt, /点名所连场景参考图是空景图.*逐项点名本镜画内新增的具体物件或变化.*严禁照抄泛词示例/u);
  assert.match(noContinuityReviewPrompt, /每个近景、特写或俯拍切镜拍是否显式锚定了本场景的地面\/墙面材质与主光来向/u);
  assert.match(noContinuityReviewPrompt, /异地实景图并建议断开/u);
  assert.match(noContinuityReviewPrompt, /严禁建议从不同地点的上一镜直接截带异地背景的整帧画面连进来/u);
  assert.match(noContinuityReviewPrompt, /3\+ 跨空间连续搬运\/走位步骤/u);
  assert.match(noContinuityReviewPrompt, /纯正向视觉词法则.*不外翻、不掀开.*未拆封闭合容器受压.*深V形塌坑.*仍散落前序碎屑或内容物/u);
  const crossSceneShotPrompt = shotPrompt(projected, { referenceRoles: ["location", "image"] });
  assert.match(crossSceneShotPrompt, /近景、特写或俯拍切镜拍也显式锚定本场景的地面\/墙面材质与主光来向.*禁止只写泛泛的「地板上」「地上」/u);
  assert.match(crossSceneShotPrompt, /普通参考图片若来自其他场景.*严禁照抄原图背景/u);
  assert.doesNotMatch(noContinuityReviewPrompt, /丢失毯子/u);
  assert.match(requests[0].prompt, /画外声源只写声学方向与质感.*严禁写入画框角落坐标或画外家电\/物体外形词/u);
  assert.match(requests[0].prompt, /严禁在 dialogue 与 soundDesign 之外用中文双引号“”编造原分镜没有的人声台词或叹词/u);
  assert.equal(requests[1].frames.length, 2);
  assert.match(requests[2].prompt, /确定性校验拦下了/u);
  assert.equal(autoResult.initialVideoPrompt, validDraft);
  assert.equal(autoResult.videoPrompt, validPolished);
  assert.equal(autoResult.finalReview.applied, true);
  assert.equal(autoResult.finalReview.fixedCount, 1);
  assert.deepEqual(autoResult.finalReview.connectionWarnings, ["建议先断开上一镜尾帧再生成视频"]);

  // 3) 独立终审阶段 shotVideoPromptReview：起草用 hydrogen medium，终审自动降档为 hydrogen low，且支持单独覆盖
  const splitRequests = [];
  const splitAnswers = [
    { videoPrompt: validDraft },
    { auditChecklist: [{ dimension: "参考图视觉对齐", status: "pass", detail: "通过" }], connectionWarnings: [], videoPrompt: validPolished },
    { auditChecklist: [{ dimension: "参考图视觉对齐", status: "pass", detail: "通过" }], connectionWarnings: [], videoPrompt: validPolished }
  ];
  const splitWorkflow = new WorkflowService({
    clients: {
      Gemini: {
        async requestCompletion(request) {
          splitRequests.push(request);
          return { content: JSON.stringify(splitAnswers.shift()), finishReason: "stop" };
        }
      }
    },
    stageDefaults: {
      animationPlan: { provider: "Gemini", model: "gemini-4-neon", thinkingLevel: "high", maxCompletionTokens: 32768 },
      shotVideoPrompt: { provider: "Gemini", model: "gemini-4-hydrogen", thinkingLevel: "medium", maxCompletionTokens: 32768 },
      shotVideoPromptReview: { provider: "Gemini", model: "gemini-4-hydrogen", thinkingLevel: "low", maxCompletionTokens: 32768 }
    }
  });
  const splitAuto = await splitWorkflow.createShotVideoPrompt({
    plan, shotId, planDigest: "digest", target: TARGET, enableFinalReview: true
  });
  assert.equal(splitRequests.length, 2);
  assert.equal(splitRequests[0].model, "gemini-4-hydrogen");
  assert.equal(splitRequests[0].thinkingLevel, "medium");
  assert.equal(splitRequests[1].model, "gemini-4-hydrogen");
  assert.equal(splitRequests[1].thinkingLevel, "low");
  assert.equal(splitAuto.writer.thinkingLevel, "medium");
  assert.equal(splitAuto.finalReview.reviewer.thinkingLevel, "low");

  const splitManual = await splitWorkflow.reviewShotVideoPrompt({
    plan, shotId, planDigest: "digest", target: TARGET, draftPrompt: validDraft,
    modelOverrides: {
      shotVideoPromptReview: { provider: "Gemini", model: "gemini-4-carbon", thinkingLevel: "medium" }
    }
  });
  assert.match(storyboardPrompt({ durationWindow: { min: 30, max: 45 }, targetDurationSeconds: 36, targetAspectRatio: "16:9", fullStory: {} }), /交代事项或日常嘱托拍中.*不改动上游逐字台词.*手部生活小动作与自然眼神过渡/u);
  assert.match(storyboardPrompt({ durationWindow: { min: 30, max: 45 }, targetDurationSeconds: 36, targetAspectRatio: "16:9", fullStory: {} }), /不写「门扇向室内推开后门后留有可藏人空隙」等后续动态.*不写「钻进闭合门后空隙」/u);
  assert.match(storyboardPrompt({ durationWindow: { min: 30, max: 45 }, targetDurationSeconds: 36, targetAspectRatio: "16:9", fullStory: {} }), /Q 版\/轻喜剧主动加戏.*不要把所有卡通表情全憋到片尾最后一镜.*绝不削平可爱鼓腮/su);
  assert.match(requests[0].prompt, /门窗闭合与遮挡物理自洽.*紧贴闭合门框一侧的实心墙边\/墙角阴影处猫腰蹲伏/u);
  assert.match(requests[0].prompt, /「蚊香眼」写「双眼瞬间变成两个高速旋转的黑白同心螺旋圆圈.*「星星眼」写「双眼瞪大、两只瞳孔化作两颗闪亮的亮金色四角星」.*「气鼓鼓包子脸」写「双颊像小仓鼠般圆滚滚鼓起/u);
  assert.match(shotPrompt({ ...projected, target: { provider: "Veo", model: "veo-3" } }), /门窗闭合与遮挡物理自洽/u);
  assert.match(shotPrompt({ ...projected, target: { provider: "LocalH3", model: "h3" } }), /门窗闭合与遮挡物理自洽/u);
  assert.match(shotPrompt({ ...projected, target: { provider: "LocalH3", model: "h3" } }), /spinning black-and-white concentric spiral dizzy circles.*bright golden four-point star pupils/u);
  assert.match(noContinuityReviewPrompt, /场景参考图中的房门被画成微开露缝但本镜分镜要求房门完全闭合.*清除「门缝」「门后空隙」/u);
  assert.match(noContinuityReviewPrompt, /拦截闭合门窗\/墙体的物理穿模矛盾.*紧贴闭合门框一侧的实心墙边\/墙角阴影处猫腰蹲伏/u);
  assert.match(noContinuityReviewPrompt, /蚊香眼写两个高速旋转的黑白同心螺旋圆圈.*星星眼写两只瞳孔化作亮金色四角星.*气鼓鼓鼓脸写双颊像小仓鼠般圆滚滚鼓起/u);
  assert.equal(splitRequests[2].model, "gemini-4-carbon");
  assert.equal(splitRequests[2].thinkingLevel, "medium");
  assert.equal(splitManual.reviewer.model, "gemini-4-carbon");
});

test("人器贴身同移防前后颠倒、Q版贴椅半蹲防悬空反端、气泡完整小人图示与收尾动静自洽全链路生效", async () => {
  const { plan } = await storyboardFixture();
  const designInput = { durationWindow: { min: 30, max: 45 }, targetDurationSeconds: 36, targetAspectRatio: "16:9", fullStory: {} };
  for (const design of [storyboardPrompt(designInput), storyboardPromptWithLockedDialogue(designInput)]) {
    assert.match(design, /人器贴身同移与头身比物理自洽.*显式写清画面左中右「谁在前、谁在后」以及道具自身的朝向/u);
    assert.match(design, /严禁笼统并列写成「右侧为木椅与某角色」/u);
    assert.match(design, /屈膝半蹲半坐、臀部持续紧贴椅面不分开.*严禁同时写「直立\/干脆起身」与「向上提使四条椅腿悬空离地」/u);
    assert.match(design, /layout 须在起始家具与目标桌台之间预留一两步可见地板空隙，不写死零空隙「紧邻摆放」/u);
  }

  const review = storyboardReviewPrompt({ input: designInput, plan });
  assert.match(review, /Q 版角色不离座半蹲带椅贴地蹭行后再停稳落定.*严禁为了凑“椅腿落地”字眼强令改成站起把四条椅腿悬空提离地面/u);
  assert.match(review, /角色贴身带座椅\/载具移动时画面左中右的人器前后排序与椅面\/车头朝向/u);
  assert.match(review, /需要挪动家具的场次在地点 layout 中是否留出了合理地板空隙/u);

  const projected = singleShotPromptInput(plan, plan.shotPlan[0].shotId, TARGET);
  for (const provider of ["LibTV", "Veo", "LocalH3"]) {
    const prompt = shotPrompt({ ...projected, target: { provider, model: "test" } });
    assert.match(prompt, /人器贴身同移与头身比物理自洽/u, provider);
    assert.match(prompt, /头顶.*气泡.*留白充足/u, provider);
    assert.match(prompt, /极简\s?Q\s?版小人.*无头长腿/u, provider);
    assert.match(prompt, /动作已停稳才写.*仍在连续移动途中切出/u, provider);
  }

  const defaultPrompt = shotPrompt(projected);
  assert.match(defaultPrompt, /理顺画面左中右的人器前后顺序与座椅\/载具自身朝向.*并承接前拍\/尾帧「人坐于椅面内」的包裹初态/u);
  assert.match(defaultPrompt, /禁用「幼女声」.*双唇轻合发出轻柔思考鼻音/u);

  const doctorWithTail = shotPromptFinalReviewPrompt(projected, "草稿", {
    referenceRoles: ["character", "location", "continuity"],
    referenceLabels: ["角色参考 · 哥伦比娅", "场景参考 · 客厅", "上一镜尾帧 · A01-尾帧.png"]
  });
  assert.match(doctorWithTail, /显式保留「人在前、椅面在身后托住臀部」的包裹初态并在桌旁近距离合理挪动/u);
  assert.match(doctorWithTail, /严禁把「画面定格在」与「朝某处挪近\/走去」拼成动静矛盾句导致人物原地踏步/u);
  assert.match(doctorWithTail, /把「幼女声」改为「幼童女声」.*双唇轻合发出轻柔思考鼻音/u);
  assert.match(doctorWithTail, /头顶气泡弹出方位是否落在画框留白充足一侧.*头身完整的极简Q版小人\+道具轮廓.*严禁保留孤立的「臀部简笔画」/u);
  assert.match(doctorWithTail, /拦截「人器前后语序颠倒与Q版贴椅悬空反端」矛盾.*角色保持屈膝半蹲臀部持续紧贴椅面不分开/u);
  assert.match(doctorWithTail, /同镜跨拍手部\/小道具握持状态闭环与承托物理一致性.*绝不同时写出悬空端的剧烈晃荡泼洒与贴桌的器皿碰碟声/u);
  assert.match(doctorWithTail, /料理台、书桌或矮柜紧贴墙面\/窗墙摆放.*直接改写为角色站在图上真实可见的台前\/内侧开阔地板上/u);
  assert.match(doctorWithTail, /明确复用图上原位已有的那一件.*不探出台面边缘浮空/u);
});

test("参考视频节点接入单镜起草与终审：抽帧送模、缓存摘要联动、按连线数量放行 @视频N 并拦截越界编号", async () => {
  const {
    connectedPromptVideos,
    promptImagesDigest,
    promptReferencesDigest,
    samePromptVideos
  } = await import("../public/shot-prompt-images.js");
  const { workflow, plan } = await storyboardFixture();
  const { shotId } = shotWithDialogueAndCharacters(plan);
  const projected = singleShotPromptInput(plan, shotId, TARGET);
  const { videoPrompt: basePrompt } = await workflow.createShotVideoPrompt({ plan, shotId, planDigest: "fixture", target: TARGET });
  const uri = n => "data:image/jpeg;base64,/9j/" + n;

  // 1) 画布参考视频节点提取与缓存摘要
  const nodes = new Map([
    ["vid-1", { id: "vid-1", type: "referenceVideo", targets: new Set([shotId]), asset: { name: "货币战争.mp4", durationSeconds: 8.5, dataUrl: "data:video/mp4;base64,AAAA" } }],
    ["vid-dup", { id: "vid-dup", type: "referenceVideo", targets: new Set([shotId]), asset: { name: "货币战争.mp4", durationSeconds: 8.5, dataUrl: "data:video/mp4;base64,AAAA" } }],
    ["vid-other", { id: "vid-other", type: "referenceVideo", targets: new Set(["A99"]), asset: { name: "别镜.mp4", durationSeconds: 5, dataUrl: "data:video/mp4;base64,BBBB" } }],
    ["vid-removed", { id: "vid-removed", type: "referenceVideo", removed: true, targets: new Set([shotId]), asset: { name: "已删.mp4", durationSeconds: 5, dataUrl: "data:video/mp4;base64,CCCC" } }],
    ["img-1", { id: "img-1", type: "image", targets: new Set([shotId]), asset: { name: "银狼.jpg", dataUrl: uri("AQ==") } }]
  ]);
  const connectedVideos = connectedPromptVideos(nodes, shotId);
  assert.equal(connectedVideos.length, 1);
  assert.equal(connectedVideos[0].name, "货币战争.mp4");
  assert.equal(connectedVideos[0].durationSeconds, 8.5);
  assert.ok(samePromptVideos(connectedVideos, [{ ...connectedVideos[0] }]));
  assert.ok(!samePromptVideos(connectedVideos, []));

  const referenceImages = [{ role: "character", name: "银狼", dataUrl: uri("AQ==") }];
  const referenceVideos = [{
    name: "货币战争.mp4",
    durationSeconds: 8.5,
    frames: [
      { timestampSeconds: 0.5, dataUrl: uri("Ag==") },
      { timestampSeconds: 5.6, dataUrl: uri("Aw==") }
    ]
  }];
  assert.equal(await promptReferencesDigest(referenceImages, []), await promptImagesDigest(referenceImages));
  const combinedDigest = await promptReferencesDigest(referenceImages, referenceVideos);
  assert.notEqual(combinedDigest, await promptImagesDigest(referenceImages));
  assert.notEqual(combinedDigest, await promptReferencesDigest(referenceImages, [{ ...referenceVideos[0], name: "另一段.mp4" }]));

  // 2) 参考视频N / @视频N 校验：未连视频仍拦截；连了 1 段时既允许 参考视频1 也允许 @视频1，但完全漏写必须报 SHOT_PROMPT_REFERENCE_VIDEO_UNREFERENCED，越界 @视频2/参考视频2 和 @图片1 仍拦截
  const promptWithRefVideo1 = basePrompt.replace(NO_BACKGROUND_MUSIC_SENTENCE, `电脑显示器内清晰播放参考视频1中的游戏界面。\n${NO_BACKGROUND_MUSIC_SENTENCE}`);
  const promptWithVideo1 = basePrompt.replace(NO_BACKGROUND_MUSIC_SENTENCE, `电脑屏幕内清晰播放 @视频1 中的游戏界面。\n${NO_BACKGROUND_MUSIC_SENTENCE}`);
  const promptWithVideo2 = basePrompt.replace(NO_BACKGROUND_MUSIC_SENTENCE, `电脑屏幕内清晰播放 @视频2 中的游戏界面。\n${NO_BACKGROUND_MUSIC_SENTENCE}`);
  const promptWithImage1 = basePrompt.replace(NO_BACKGROUND_MUSIC_SENTENCE, `参考 @图片1 与 参考视频1。\n${NO_BACKGROUND_MUSIC_SENTENCE}`);
  assert.deepEqual(
    shotVideoPromptViolations({ videoPrompt: promptWithRefVideo1 }, projected, { referenceVideoCount: 0 }).map(i => i.code),
    ["SHOT_PROMPT_UNBOUND_REFERENCE_TOKEN"]
  );
  assert.deepEqual(
    shotVideoPromptViolations({ videoPrompt: promptWithVideo1 }, projected, { referenceVideoCount: 0 }).map(i => i.code),
    ["SHOT_PROMPT_UNBOUND_REFERENCE_TOKEN"]
  );
  assert.deepEqual(
    shotVideoPromptViolations({ videoPrompt: promptWithRefVideo1 }, projected, { referenceVideoCount: 1 }),
    []
  );
  assert.deepEqual(
    shotVideoPromptViolations({ videoPrompt: promptWithVideo1 }, projected, { referenceVideoCount: 1 }),
    []
  );
  // 回放真实失败样本：连了参考视频1但正文只泛写屏幕蓝光、未引用参考视频1 -> 确定性校验必须拦下
  assert.deepEqual(
    shotVideoPromptViolations({ videoPrompt: basePrompt }, projected, { referenceVideoCount: 1 }).map(i => i.code),
    ["SHOT_PROMPT_REFERENCE_VIDEO_UNREFERENCED"]
  );
  assert.deepEqual(
    shotVideoPromptViolations({ videoPrompt: promptWithVideo2 }, projected, { referenceVideoCount: 1 }).map(i => i.code),
    ["SHOT_PROMPT_UNBOUND_REFERENCE_TOKEN", "SHOT_PROMPT_REFERENCE_VIDEO_UNREFERENCED"]
  );
  assert.deepEqual(
    shotVideoPromptViolations({ videoPrompt: promptWithImage1 }, projected, { referenceVideoCount: 1 }).map(i => i.code),
    ["SHOT_PROMPT_UNBOUND_REFERENCE_TOKEN"]
  );
  // Google 视频模型禁止 @视频1，仍报未绑定编号
  const googleProjected = singleShotPromptInput(plan, shotId, { provider: "Veo", model: "veo-3" });
  assert.ok(
    shotVideoPromptViolations({ videoPrompt: promptWithVideo1 }, googleProjected, { referenceVideoCount: 1 })
      .some(i => i.code === "SHOT_PROMPT_UNBOUND_REFERENCE_TOKEN")
  );

  // 3) DeepSeek 纯文本模型连了参考视频（即便无参考图）也必须显式拒收
  await assert.rejects(
    workflow.createShotVideoPrompt({ plan, shotId, planDigest: "fixture", target: TARGET, referenceVideos, referenceImagesDigest: combinedDigest }),
    /支持图片输入/
  );

  // 4) 起草 + 自动终审 + 手动终审都会收到参考视频关键帧，漏写参考视频1时触发确定性诊断重试并强制补齐
  const requests = scriptedClient(workflow, [
    { videoPrompt: promptWithRefVideo1 },
    {
      auditChecklist: [{ dimension: "参考图视觉对齐", status: "pass", detail: "忘记引用参考视频1" }],
      connectionWarnings: [],
      videoPrompt: basePrompt
    },
    {
      auditChecklist: [{ dimension: "参考图视觉对齐", status: "fixed", detail: "已核对参考视频1关键帧并补写进显示器画面" }],
      connectionWarnings: [],
      videoPrompt: promptWithRefVideo1
    },
    {
      auditChecklist: [{ dimension: "参考图视觉对齐", status: "pass", detail: "手动终审已核对参考视频1关键帧" }],
      connectionWarnings: [],
      videoPrompt: promptWithVideo1
    }
  ]);

  const autoResult = await workflow.createShotVideoPrompt({
    plan, shotId, planDigest: "fixture", target: TARGET,
    referenceImages, referenceVideos, referenceImagesDigest: combinedDigest,
    enableFinalReview: true
  });
  assert.equal(requests.length, 3);
  // 起草模型（第 1 次调用）与终审模型（第 2、3 次调用）都拿到了图片 + 2 帧视频关键帧
  for (const req of requests) {
    assert.deepEqual(req.frames.map(f => f.dataUrl), [uri("AQ=="), uri("Ag=="), uri("Aw==")]);
    assert.match(req.frames[1].label, /参考视频 · 视频1（货币战争\.mp4 · 时长 8\.5 秒 · 关键帧 1\/2 · 0\.5s）/u);
    assert.match(req.frames[2].label, /参考视频 · 视频1（货币战争\.mp4 · 时长 8\.5 秒 · 关键帧 2\/2 · 5\.6s）/u);
  }
  assert.match(requests[0].prompt, /本镜已实际连接 1 段参考视频（参考视频1）/u);
  assert.match(requests[0].prompt, /货币战争\.mp4.*附 2 帧关键画面/u);
  assert.match(requests[1].prompt, /参考视频画面强制核对.*参考视频1「货币战争\.mp4」/u);
  assert.match(requests[1].prompt, /强制落实.*补写进对应 beat/u);
  assert.match(requests[2].prompt, /SHOT_PROMPT_REFERENCE_VIDEO_UNREFERENCED/u);
  assert.equal(autoResult.videoPrompt, promptWithRefVideo1);
  assert.equal(autoResult.referenceImagesDigest, combinedDigest);
  assert.ok(!JSON.stringify(autoResult).includes("data:image"));

  // 手动终审仅带参考视频（不带参考图）也正常把视频关键帧送审并保留 @视频1
  const manualResult = await workflow.reviewShotVideoPrompt({
    plan, shotId, planDigest: "fixture", target: TARGET,
    draftPrompt: promptWithVideo1,
    referenceVideos,
    referenceImagesDigest: combinedDigest
  });
  assert.equal(requests.length, 4);
  assert.deepEqual(requests[3].frames.map(f => f.dataUrl), [uri("Ag=="), uri("Aw==")]);
  assert.match(requests[3].prompt, /参考视频1：货币战争\.mp4/u);
  assert.equal(manualResult.videoPrompt, promptWithVideo1);
  assert.equal(manualResult.referenceImagesDigest, combinedDigest);
});

test("参考音频节点接入单镜起草与终审：精确对齐运行时 @音频N 序号、支持替换指定哼唱台词、Gemini 原音送模与非音频模型降级保护", async () => {
  const {
    connectedPromptAudios,
    promptImagesDigest,
    promptReferencesDigest,
    samePromptAudios
  } = await import("../public/shot-prompt-images.js");
  const { shotNodeInputs } = await import("../public/storyboard-material-nodes.js");
  const { workflow, plan } = await storyboardFixture();
  const { shotId } = shotWithDialogueAndCharacters(plan);
  const shot = plan.shotPlan.find(s => s.shotId === shotId);
  const firstBeatWithDialogue = shot.beats.find(b => b.dialogue.length > 0);
  const replacedLine = firstBeatWithDialogue.dialogue[0];
  const projected = singleShotPromptInput(plan, shotId, TARGET);
  const { videoPrompt: basePrompt } = await workflow.createShotVideoPrompt({ plan, shotId, planDigest: "fixture", target: TARGET });
  const audioDataUrl = "data:audio/mpeg;base64,SUQzBAAAAAA=";

  // 1) 画布音频节点提取、替换台词绑定与缓存摘要联动
  const nodes = new Map([
    ["aud-1", {
      id: "aud-1",
      type: "referenceAudio",
      targets: new Set([shotId]),
      text: "开场哥伦比娅贴门闭眼哼唱旋律，第5秒开门戛然而止",
      replacesDialogue: { shotId, speaker: replacedLine.speaker, text: replacedLine.text },
      asset: { mediaType: "audio", source: "upload", name: "新月的摇篮曲（其一）伴月同眠.mp3", durationSeconds: 4.0, sizeBytes: 4096, dataUrl: audioDataUrl }
    }],
    ["aud-empty", {
      id: "aud-empty",
      type: "referenceAudio",
      targets: new Set([shotId]),
      text: "尚未上传音频的空节点",
      asset: null
    }],
    ["aud-other", {
      id: "aud-other",
      type: "referenceAudio",
      targets: new Set(["A99"]),
      text: "",
      asset: { mediaType: "audio", source: "upload", name: "别镜.mp3", durationSeconds: 3.0, sizeBytes: 1024, dataUrl: "data:audio/mpeg;base64,BBBB" }
    }]
  ]);
  const nodeInputs = shotNodeInputs(nodes, shotId);
  assert.equal(nodeInputs.audios.length, 1);
  assert.equal(nodeInputs.audios[0].audioNote, "开场哥伦比娅贴门闭眼哼唱旋律，第5秒开门戛然而止");
  assert.deepEqual(nodeInputs.audios[0].replacesDialogue, { speaker: replacedLine.speaker, text: replacedLine.text });

  const connectedAudios = connectedPromptAudios(nodes, shotId);
  assert.equal(connectedAudios.length, 1);
  assert.equal(connectedAudios[0].name, "新月的摇篮曲（其一）伴月同眠.mp3");
  assert.ok(samePromptAudios([{ index: 2, ...connectedAudios[0] }], [{ index: 2, ...connectedAudios[0] }]));
  assert.ok(!samePromptAudios([{ index: 2, ...connectedAudios[0] }], [{ index: 1, ...connectedAudios[0] }]));

  // 模拟前面已有 1 段角色音色样音（参考音频1），因此画布音频节点运行时序号为 2（@音频2 / 参考音频2）
  const referenceAudios = [{
    index: 2,
    name: "新月的摇篮曲（其一）伴月同眠.mp3",
    durationSeconds: 4.0,
    dataUrl: audioDataUrl,
    note: "开场闭眼哼唱旋律",
    replacesDialogue: { speaker: replacedLine.speaker, text: replacedLine.text }
  }];
  const audioDigest = await promptReferencesDigest([], [], referenceAudios);
  assert.notEqual(audioDigest, await promptImagesDigest([]));
  assert.notEqual(audioDigest, await promptReferencesDigest([], [], [{ ...referenceAudios[0], replacesDialogue: undefined }]));

  // 2) 确定性判据校验：
  // - 未连参考音频时写 @音频2 报 SHOT_PROMPT_UNBOUND_REFERENCE_TOKEN
  // - 连了 index=2 时，写 @音频1（角色样音编号）报 UNBOUND + AUDIO_UNREFERENCED；漏写报 AUDIO_UNREFERENCED
  // - 指定 replacesDialogue 后，若仍把被替换的原台词写进双引号，报 SHOT_PROMPT_REPLACED_DIALOGUE_CONFLICT；去掉被替换原台词并写 @音频2 则完美通过！
  const promptReplacedClean = basePrompt
    .replaceAll(`“${replacedLine.text}”`, "伴随 @音频2 中的空灵摇篮曲旋律轻柔哼唱")
    .replaceAll(`${replacedLine.speaker}：${replacedLine.text}`, `${replacedLine.speaker}伴随 @音频2 中的空灵摇篮曲旋律轻柔哼唱`);
  const promptStillQuotedConflict = basePrompt.replace(
    NO_BACKGROUND_MUSIC_SENTENCE,
    `伴随 @音频2 哼唱：“${replacedLine.text}”。\n${NO_BACKGROUND_MUSIC_SENTENCE}`
  );
  const promptWrongAudioIndex1 = promptReplacedClean.replaceAll("@音频2", "@音频1");

  assert.deepEqual(
    shotVideoPromptViolations({ videoPrompt: promptReplacedClean }, projected, { referenceAudios: [] }).map(i => i.code),
    ["SHOT_PROMPT_DIALOGUE_MISSING", "SHOT_PROMPT_UNBOUND_REFERENCE_TOKEN"]
  );
  assert.deepEqual(
    shotVideoPromptViolations({ videoPrompt: promptReplacedClean }, projected, { referenceAudios }),
    []
  );
  assert.deepEqual(
    shotVideoPromptViolations({ videoPrompt: promptStillQuotedConflict }, projected, { referenceAudios }).map(i => i.code),
    ["SHOT_PROMPT_REPLACED_DIALOGUE_CONFLICT"]
  );
  assert.deepEqual(
    shotVideoPromptViolations({ videoPrompt: promptWrongAudioIndex1 }, projected, { referenceAudios }).map(i => i.code),
    ["SHOT_PROMPT_UNBOUND_REFERENCE_TOKEN", "SHOT_PROMPT_REFERENCE_AUDIO_UNREFERENCED"]
  );

  // 3) Gemini 写稿模型会直接收到 data:audio/mpeg 内联音频；MiMo/Qwen 写稿模型不把 data:audio 塞进图片 frames，但照常收到结构化音频定位与替换指令
  const mimoRequests = scriptedClient(workflow, [{ videoPrompt: promptReplacedClean }]);
  const mimoDraft = await workflow.createShotVideoPrompt({
    plan, shotId, planDigest: "fixture", target: TARGET,
    referenceAudios, referenceImagesDigest: audioDigest
  });
  assert.equal(mimoRequests.length, 1);
  assert.deepEqual(mimoRequests[0].frames || [], []);
  assert.match(mimoRequests[0].prompt, /参考音频2（新月的摇篮曲（其一）伴月同眠\.mp3，时长 4\.0 秒/u);
  assert.match(mimoRequests[0].prompt, /指定替换角色/u);
  assert.equal(mimoDraft.videoPrompt, promptReplacedClean);

  const geminiRequests = [];
  workflow.clients.Gemini = {
    async requestCompletion(req) {
      geminiRequests.push(req);
      const payload = geminiRequests.length === 1
        ? { videoPrompt: promptReplacedClean }
        : {
            auditChecklist: [{ dimension: "音效瘦身与静默留白", status: "pass", detail: "已核对 @音频2 替换哼唱台词位置" }],
            connectionWarnings: [],
            videoPrompt: promptReplacedClean
          };
      return { parsed: payload, content: JSON.stringify(payload), finishReason: "stop", requestId: "", usage: null, raw: JSON.stringify(payload) };
    }
  };
  const geminiResult = await workflow.createShotVideoPrompt({
    plan, shotId, planDigest: "fixture", target: TARGET,
    referenceAudios, referenceImagesDigest: audioDigest,
    enableFinalReview: true,
    modelOverrides: {
      shotVideoPrompt: { provider: "Gemini", model: "gemini-4-hydrogen" },
      shotVideoPromptReview: { provider: "Gemini", model: "gemini-4-hydrogen" }
    }
  });
  assert.equal(geminiRequests.length, 2);
  assert.deepEqual(geminiRequests[0].frames.map(f => f.dataUrl), [audioDataUrl]);
  assert.match(geminiRequests[0].frames[0].label, /参考音频 · 音频2（新月的摇篮曲（其一）伴月同眠\.mp3 · 时长 4\.0 秒/u);
  assert.deepEqual(geminiRequests[1].frames.map(f => f.dataUrl), [audioDataUrl]);
  assert.equal(geminiResult.videoPrompt, promptReplacedClean);
  assert.ok(!JSON.stringify(geminiResult).includes("data:audio"));
});
