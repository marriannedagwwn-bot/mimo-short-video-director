import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DirectorPlanLibrary } from "../src/director-plan-library.js";
import { WorkflowService } from "../src/workflow.js";
import {
  DIRECTOR_PLAN_TOPICS_LIMITS,
  DirectorPlanInputError,
  buildPlanStateFromTopic,
  normalizeDirectorPlanTopicsInput
} from "../public/director-plan-state.js";
import { selectCrossCastTuningScripts } from "../src/director-plan-comedy-prototypes.js";
import { DirectorV7Client, DIRECTOR_V7_HYBRID_MODEL, DIRECTOR_V7_PROVIDER } from "../src/director-v7-client.js";

test("跨班底调频样片自动防串词（供成稿终审精修使用）", () => {
  const hsrTuning = selectCrossCastTuningScripts({ characterNames: ["刃", "银狼", "星", "卡芙卡"] });
  assert.equal(hsrTuning.length, 2);
  assert.ok(hsrTuning.every((s) => !s.script.includes("银狼") && !s.script.includes("芝麻酥")), "星铁系列应选用跨班底原神样片调频");

  const genshinTuning = selectCrossCastTuningScripts({ characterNames: ["哥伦比娅", "桑多涅"] });
  assert.equal(genshinTuning.length, 2);
  assert.ok(genshinTuning.every((s) => !s.script.includes("哥伦比娅") && !s.script.includes("桑多涅")), "原神系列应选用跨班底星铁样片调频");
});

test("选题直出管线：已彻底下线旧 6 进 2 盲评，默认一次直出 2 条选题且支持无本地 LoRA 的纯云端 DirectorV7 混合模式", async (t) => {
  assert.equal(DIRECTOR_PLAN_TOPICS_LIMITS.defaultCount, 2);
  assert.equal(normalizeDirectorPlanTopicsInput({}).count, 2);
  assert.throws(
    () => normalizeDirectorPlanTopicsInput({ enableTopicReview: true }),
    DirectorPlanInputError,
    "已下线的 enableTopicReview 字段应被输入契约拒绝"
  );

  // 纯云端（无 DIRECTOR_V7_BASE_URL 或本地回环未启动）+ geminiCloudEnabled 时，checkHealth 返回可用
  const cloudV7 = new DirectorV7Client({
    baseUrl: "",
    model: DIRECTOR_V7_HYBRID_MODEL,
    geminiCloudEnabled: true
  });
  const emptyUrlHealth = await cloudV7.checkHealth();
  assert.equal(emptyUrlHealth.reachable, true);
  assert.equal(emptyUrlHealth.modelAvailable, true);
  assert.equal(emptyUrlHealth.cloudOnly, true);
  assert.deepEqual(emptyUrlHealth.modelIds, [DIRECTOR_V7_HYBRID_MODEL]);

  const loopbackCloudV7 = new DirectorV7Client({
    baseUrl: "http://127.0.0.1:8081/v1",
    model: DIRECTOR_V7_HYBRID_MODEL,
    geminiCloudEnabled: true,
    localLifecycle: { canAutoManage: () => false }
  });
  const loopbackHealth = await loopbackCloudV7.checkHealth();
  assert.equal(loopbackHealth.reachable, true);
  assert.equal(loopbackHealth.cloudOnly, true);

  const dir = await mkdtemp(path.join(tmpdir(), "dp-direct-topics-"));
  const lib = new DirectorPlanLibrary(path.join(dir, "library.sqlite"), "test-secret");
  t.after(async () => {
    lib.database?.close();
    await rm(dir, { recursive: true, force: true });
  });

  const series = "星铁直出测试";
  await lib.save({ series, kind: "character", subject: "星", facet: "人设与OOC红线", aliases: ["星宝"], detail: "两三岁Q版幼崽，叫刃二舅、银狼小姨。" });
  await lib.save({ series, kind: "character", subject: "刃", facet: "人设与OOC红线", aliases: ["二舅"], detail: "冷面寡言猫奴二舅。" });
  await lib.save({ series, kind: "character", subject: "银狼", facet: "人设与OOC红线", aliases: ["小姨"], detail: "爱打掌机的毒舌小姨。" });

  let calls = 0;
  const searchFlags = [];
  const workflow = new WorkflowService({
    clients: {
      DirectorV7: cloudV7,
      Gemini: {
        config: { model: "gemini-4-argon" },
        async requestCompletion(req) {
          searchFlags.push(Boolean(req.googleSearch));
          return {
            content: JSON.stringify({
              subject: "点刀哥带娃",
              origin: "星穹铁道玩家社区名梗",
              meaning: "调侃刃在日常同人里被迫给全屋当保姆厨师",
              pattern: "冷面高危剑客一脸肃杀地做最琐碎的带娃家务",
              scene: "厨房或客厅带娃日常",
              detail: "刃系着小黄鸭围裙一言不发切苹果兔",
              terms: ["做饭", "带娃"],
              url: "",
              knownVariants: ["点刀哥围裙焊死"],
              variants: [
                {
                  name: "点刀哥围裙焊死",
                  axis: "人设错位",
                  angle: "适配刃在厨房给星宝热牛奶",
                  delivery: "嘴上冷哼说顺手，温度计掐得一秒不差"
                },
                {
                  name: "剑客辅食大师",
                  axis: "大词小用",
                  angle: "适配刃切水果拼盘",
                  delivery: "拔剑寒光一闪，盘里整整齐齐八只小兔子苹果"
                }
              ]
            }),
            finishReason: "stop"
          };
        },
        async generateJson(req) {
          if (req.googleSearch !== undefined) {
            const comp = await this.requestCompletion(req);
            return JSON.parse(comp.content);
          }
          calls += 1;
          return {
            blueprints: [
              {
                title: "刃：这罐猫粮本来就没装满",
                mechanism: "星宝偷拿冻干喂猫被抓包，刃反手护猫把空罐说成出厂少装",
                openingHook: "刃拎起只剩底儿的冻干罐，星宝双手背在身后疯狂摇头：「我没喂芝麻酥！」",
                fourBeats: [
                  "1. 起手／0-20秒：刃举着轻飘飘的铁罐看星宝，星宝指着猫碗说是罐子自己漏了。",
                  "2. 升级／20-45秒：银狼路过顺手拿电子秤一称，连罐带盖只剩二十克。",
                  "3. 转折／45-68秒：芝麻酥打了个响亮冻干饱嗝蹭刃裤腿，银狼伸手要罚星宝零花钱。",
                  "4. 收尾／68-85秒：刃面无表情把秤归零按住，冷声宣布出厂克数虚标。"
                ],
                endingFreeze: "刃把空罐扣回柜顶吐出四字「厂家偷工」，银狼举着账单当场卡壳定格。"
              },
              {
                title: "银狼：谁准你拿掌机垫桌脚的",
                mechanism: "茶几腿晃动洒牛奶，星宝认真找最平的板子垫桌脚选中了银狼旧掌机盒",
                openingHook: "星宝趴在茶几底下用力塞进一个蓝黑硬盒，奶声宣布：「桌子不晃啦！」",
                fourBeats: [
                  "1. 起手／0-20秒：星宝拍拍稳当的茶几把热牛奶放上去，银狼打着哈欠出来找卡带盒。",
                  "2. 升级／20-45秒：银狼顺着星宝骄傲指的方向低头，看见限量空盒正顶着桌腿。",
                  "3. 转折／45-68秒：银狼刚要抽盒，刃把刚泡满的滚烫紫砂茶壶稳稳放到茶几正中。",
                  "4. 收尾／68-85秒：刃瞥了一眼桌脚评价高度正好，银狼捏着盒角抽也不是不抽也不是。"
                ],
                endingFreeze: "银狼蹲在桌角死死扶住茶几边咬牙挤出「等他喝完！」，星宝顺手把另一只热茶杯也摆了上去。"
              }
            ]
          };
        }
      }
    },
    stageDefaults: {
      storyPlanner: { provider: DIRECTOR_V7_PROVIDER, model: DIRECTOR_V7_HYBRID_MODEL, maxCompletionTokens: 16384 },
      storyPlannerReview: { provider: "Gemini", model: "gemini-4-argon", maxCompletionTokens: 32768 }
    },
    directorPlanLibrary: lib
  });

  const out = await workflow.createDirectorPlanTopics({
    series,
    creatorContext: { fixedCharacter: "", vertical: "二次元Q版轻喜剧" }
  });
  assert.equal(calls, 1, "只执行 1 次直出调用，不再追加第 2 次盲评调用");
  assert.equal(out.topics.length, 2);
  assert.equal("topicReview" in out, false);
  assert.equal(out.topics[0].review, undefined);

  const planState = buildPlanStateFromTopic(out.topics[0]);
  assert.ok(!planState.confirmed.some((c) => c.topic === "总编导加狠一刀"));

  // DirectorV7 极速混合模式下，系列梗工坊 AI 查梗溯源同样自动路由到云端 Gemini 并开启 Google Search
  const memeRes = await workflow.researchDirectorPlanMeme({
    series,
    query: "点刀哥带娃"
  });
  assert.equal(searchFlags.at(-1), true);
  assert.equal(memeRes.metadata.storyPlanner.hybridMode, DIRECTOR_V7_HYBRID_MODEL);
});

test("通用草稿精修（80→92分剧本医生）：跨班底 9.2 分原片标尺自动隔离同班底粘连、四维升维标尺与 What/How 权限解绑生效，且 slice_of_life 合法反例零误注入", async () => {
  const {
    DIRECTOR_PLAN_DRAFT_POLISH_SYSTEM_PROMPT,
    directorPlanDraftPrompt,
    directorPlanDraftPolishPrompt
  } = await import("../src/director-plan-prompts.js");
  const { BUILTIN_STYLE_BIBLE_PRESETS } = await import("../src/director-plan-style-bibles.js");

  assert.match(DIRECTOR_PLAN_DRAFT_POLISH_SYSTEM_PROMPT, /80→92 分通用四维剧本医生诊断/u);
  assert.match(DIRECTOR_PLAN_DRAFT_POLISH_SYSTEM_PROMPT, /势能高度差 \/ 情绪斜率/u);
  assert.match(DIRECTOR_PLAN_DRAFT_POLISH_SYSTEM_PROMPT, /严禁未点破先呛声自曝戒备/u);
  assert.match(DIRECTOR_PLAN_DRAFT_POLISH_SYSTEM_PROMPT, /对手戏「去工具人捧哏化 \/ 专属刀法激活」/u);
  assert.match(DIRECTOR_PLAN_DRAFT_POLISH_SYSTEM_PROMPT, /静音画面自证 \/ 零长字乱码依赖/u);
  assert.match(DIRECTOR_PLAN_DRAFT_POLISH_SYSTEM_PROMPT, /1–2 秒假安全区 \/ 错频留白/u);
  assert.match(DIRECTOR_PLAN_DRAFT_POLISH_SYSTEM_PROMPT, /不可推翻的硬锁（What · 事件主权与红线）/u);
  assert.match(DIRECTOR_PLAN_DRAFT_POLISH_SYSTEM_PROMPT, /授权精修重构的演出层（How/u);
  assert.doesNotMatch(DIRECTOR_PLAN_DRAFT_POLISH_SYSTEM_PROMPT, /泡芙|苦茶|面包|木槌|勺柄/u);

  const comedyBible = { presetId: "comedy-contrast-45ep", title: BUILTIN_STYLE_BIBLE_PRESETS[0].title };

  // 1. 原神剧组初稿精修 -> 自动注入星铁 9.2 分跨班底原片（零原神样片粘连）
  const genshinPolishPrompt = directorPlanDraftPolishPrompt({
    creatorContext: { fixedCharacter: "", vertical: "二次元Q版轻喜剧", aspectRatio: "16:9" },
    planState: {
      narrativeMode: "dramatic",
      confirmed: [{ id: "D1", topic: "双人戏", statement: "茜特菈莉死撑批判审阅被瑞希套话反噬", source: "author" }],
      delegated: [{ id: "G1", topic: "道具", scope: "写有大字批注的小说与抱枕" }],
      lockedDialogue: ["奶奶我这是批判性审阅！"]
    },
    initialDraft: {
      title: "茜特菈莉：奶奶我这是批判性审阅！",
      storyText: "**1　内　客厅　日　（0–20 秒）**\n\n> 茜特菈莉：奶奶我这是批判性审阅！",
      dialogueLines: [
        { speaker: "茜特菈莉", line: "奶奶我这是批判性审阅！" },
        { speaker: "梦见月瑞希", line: "八重堂刚出的新刊呢。" }
      ]
    },
    styleBible: comedyBible
  });
  assert.match(genshinPolishPrompt, /9\.2 分跨班底原片演出标尺/u);
  assert.match(genshinPolishPrompt, /老刃戏银狼/u);
  assert.match(genshinPolishPrompt, /星宝：小姨醒醒，你该睡觉了/u);
  assert.doesNotMatch(genshinPolishPrompt, /哥伦比娅：柠檬水怎么卖/u);
  assert.match(genshinPolishPrompt, /事件主权 What 不可推翻；起手势能、视觉载体与非锁定对白 How 允许精修升维/u);

  // 2. 星铁 / 原创班底初稿精修 -> 自动注入原神 9.2 分跨班底原片（零星铁样片粘连）
  const originalCastPolishPrompt = directorPlanDraftPolishPrompt({
    creatorContext: { fixedCharacter: "林叔，古板修表匠", vertical: "日常反差轻喜剧", aspectRatio: "16:9" },
    planState: { narrativeMode: "dramatic", confirmed: [], delegated: [], lockedDialogue: [] },
    initialDraft: {
      title: "林叔：这表绝对一秒不差",
      storyText: "**1　内　钟表铺　日　（0–20 秒）**\n\n> 林叔：这表绝对一秒不差。",
      dialogueLines: [{ speaker: "林叔", line: "这表绝对一秒不差。" }]
    },
    styleBible: comedyBible
  });
  assert.match(originalCastPolishPrompt, /9\.2 分跨班底原片演出标尺/u);
  assert.match(originalCastPolishPrompt, /哥伦比娅：柠檬水怎么卖/u);
  assert.match(originalCastPolishPrompt, /析构万理的发条公主，有你的快递/u);
  assert.doesNotMatch(originalCastPolishPrompt, /老刃戏银狼/u);

  // 3. 合法反例：slice_of_life 温情写实生活流 -> 绝不注入喜剧 9.2 原片标尺与强反转规则
  const quietSlicePrompt = directorPlanDraftPolishPrompt({
    creatorContext: { fixedCharacter: "林叔，修表匠", vertical: "写实温情短片", characterArtStyle: "水彩手绘" },
    planState: { narrativeMode: "slice_of_life", confirmed: [], delegated: [], lockedDialogue: [] },
    initialDraft: {
      title: "雨天的钟表铺",
      storyText: "**1　内　钟表铺　日　（0–20 秒）**\n\n雨滴敲在玻璃窗上。",
      dialogueLines: []
    },
    styleBible: null
  });
  assert.doesNotMatch(quietSlicePrompt, /9\.2 分跨班底原片演出标尺/u);
  assert.doesNotMatch(quietSlicePrompt, /精修标尺（单核递进处境喜剧）/u);

  const upstreamDraftPrompt = directorPlanDraftPrompt({
    creatorContext: { fixedCharacter: "林叔，修表匠", vertical: "日常反差轻喜剧" },
    planState: { narrativeMode: "dramatic", confirmed: [], openingPremises: [], lockedDialogue: [] },
    styleBible: comedyBible
  });
  assert.match(upstreamDraftPrompt, /核心铁证零长字依赖/u);
  assert.match(upstreamDraftPrompt, /起手势能高度差 \+ 对手戏专属刀法/u);
});
