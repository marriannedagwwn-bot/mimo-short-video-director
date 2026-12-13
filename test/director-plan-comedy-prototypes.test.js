import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DirectorPlanLibrary } from "../src/director-plan-library.js";
import { WorkflowService } from "../src/workflow.js";
import { buildPlanStateFromTopic } from "../public/director-plan-state.js";
import {
  CLASSIC_COMEDY_PROTOTYPES,
  DIRECTOR_PLAN_TOPICS_CRITIC_MARKER,
  pickComedyPrototypes,
  selectCrossCastTuningScripts
} from "../src/director-plan-comedy-prototypes.js";

test("经典喜剧原型池与跨班底调频样片自动防串词", () => {
  assert.ok(CLASSIC_COMEDY_PROTOTYPES.length >= 30);
  const picked = pickComedyPrototypes({ count: 6, avoidNames: [CLASSIC_COMEDY_PROTOTYPES[0].name] });
  assert.equal(picked.length, 6);
  assert.equal(new Set(picked.map((p) => p.id)).size, 6);
  assert.ok(!picked.some((p) => p.id === CLASSIC_COMEDY_PROTOTYPES[0].id));

  const hsrTuning = selectCrossCastTuningScripts({ characterNames: ["刃", "银狼", "星", "卡芙卡"] });
  assert.equal(hsrTuning.length, 2);
  assert.ok(hsrTuning.every((s) => !s.script.includes("银狼") && !s.script.includes("芝麻酥")), "星铁系列应选用跨班底原神样片调频");

  const genshinTuning = selectCrossCastTuningScripts({ characterNames: ["哥伦比娅", "桑多涅"] });
  assert.equal(genshinTuning.length, 2);
  assert.ok(genshinTuning.every((s) => !s.script.includes("哥伦比娅") && !s.script.includes("桑多涅")), "原神系列应选用跨班底星铁样片调频");
});

test("WorkflowService.createDirectorPlanTopics：真实角色卡 + 跨班底调频 + 经典原型池生成 6 条并自动盲评 6 进 2 + 加狠一刀", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "dp-proto-6to2-"));
  const lib = new DirectorPlanLibrary(path.join(dir, "library.sqlite"), "test-secret");
  t.after(async () => {
    lib.database?.close();
    await rm(dir, { recursive: true, force: true });
  });

  const series = "星铁实测";
  await lib.save({ series, kind: "character", subject: "星", facet: "人设与OOC红线", aliases: ["星宝"], detail: "两三岁Q版幼崽，叫刃二舅、银狼小姨，说话3-10字奶音短句。" });
  await lib.save({ series, kind: "character", subject: "刃", facet: "人设与OOC红线", aliases: ["二舅", "点刀哥"], detail: "冷面寡言猫奴二舅，说话2-6字短句。" });
  await lib.save({ series, kind: "character", subject: "银狼", facet: "人设与OOC红线", aliases: ["小姨"], detail: "爱打掌机的毒舌小姨，叫刃点刀哥。" });
  await lib.save({ series, kind: "character", subject: "卡芙卡", facet: "人设与OOC红线", aliases: ["妈妈"], detail: "优雅控场大家长，叫星宝贝。" });
  lib.setStyleBible({
    series,
    styleBible: { title: "旧长圣经", content: "1. 系列定位\n长篇圣经正文标尺测试标记。\n2. 节奏规则\n四拍公式。", enabled: true }
  });

  const step1Topics = Array.from({ length: 6 }, (_, i) => ({
    id: `T${i + 1}`,
    title: `测试选题标题${i + 1}`,
    tagline: `测试核心看点${i + 1}`,
    openingHook: `客厅开场画面${i + 1}`,
    coreConflict: `中段冲突一${i + 1}`,
    escalationSecond: `中段冲突二${i + 1}`,
    endingTwist: `收尾反差${i + 1}`,
    visualPeakMoment: `Q版脑补奇观${i + 1}`,
    delayedColdGag: `慢半拍冷碎梗${i + 1}`,
    codaPunch: `15秒二次暴击尾声${i + 1}`,
    cast: ["银狼", "星", "刃"],
    estimatedSeconds: 95,
    narrativeMode: "dramatic",
    engineId: "",
    engineName: ""
  }));

  const step2Critic = {
    evaluations: step1Topics.map((item, idx) => ({
      id: item.id,
      scores: {
        castFidelity: idx === 2 || idx === 4 ? 5 : 3,
        comedySurprise: idx === 2 || idx === 4 ? 5 : 2,
        visualPunch: idx === 2 || idx === 4 ? 5 : 3,
        tempContrast: idx === 2 || idx === 4 ? 4 : 3,
        viralPotential: idx === 2 || idx === 4 ? 5 : 2
      },
      totalScore: idx === 2 || idx === 4 ? 24 : 13,
      verdict: idx === 2 || idx === 4 ? "KEEP_TOP2" : "KILL",
      critique: idx === 2 || idx === 4 ? "人设还原度拉满且爆笑" : "套路偏旧"
    })),
    topRecommendations: [
      { id: "T3", whyKeep: "画面最炸且 100% 贴合角色口吻", punchUp: "尾声补一句刃冷脸吐出两字「垫虚。」" },
      { id: "T5", whyKeep: "回旋镖狠且全员在线", punchUp: "门外补一句刃问紫砂壶，星宝大喊卖掉小姨" }
    ]
  };

  const requests = [];
  const responses = [step1Topics, step2Critic];
  let callIndex = 0;
  const workflow = new WorkflowService({
    clients: {
      Gemini: {
        async requestCompletion(req) {
          requests.push(req);
          const payload = callIndex === 0 ? { topics: responses[0] } : responses[1];
          callIndex += 1;
          return { content: JSON.stringify(payload), finishReason: "stop" };
        }
      }
    },
    stageDefaults: {
      storyPlanner: { provider: "Gemini", model: "gemini-4-argon", maxCompletionTokens: 16384 },
      storyPlannerReview: { provider: "Gemini", model: "gemini-4-argon", maxCompletionTokens: 16384 }
    },
    directorPlanLibrary: lib
  });

  const out = await workflow.createDirectorPlanTopics({
    series,
    count: 6,
    creatorContext: { fixedCharacter: "", vertical: "二次元Q版轻喜剧" }
  });

  assert.equal(requests.length, 2, "Step 1 生成 6 条 + Step 2 盲评 6 进 2");
  assert.ok(requests[0].prompt.includes("跨班底调频样片"), "Step 1 应注入跨班底原片调频");
  assert.ok(requests[0].prompt.includes("外部经典喜剧原型"), "Step 1 应注入经典喜剧原型池");
  assert.ok(requests[0].prompt.includes("本系列真实角色资料卡"), "Step 1 应严格注入真实资料库角色卡");
  assert.ok(!requests[0].prompt.includes("长篇圣经正文标尺测试标记"), "新原型模式下不再塞入长篇圣经说教");
  assert.ok(!requests[0].prompt.includes("可选故事引擎库"), "无用户自定义引擎时不再塞入 10 张旧单集大纲引擎");
  assert.ok(requests[1].prompt.includes(DIRECTOR_PLAN_TOPICS_CRITIC_MARKER), "Step 2 应执行盲评");
  assert.ok(requests[1].prompt.includes("两三岁Q版幼崽"), "Step 2 盲评应拿到真实角色资料卡核验 OOC");

  assert.equal(out.topics.length, 6);
  assert.equal(out.topicReview?.enabled, true);
  assert.deepEqual(out.topics.slice(0, 2).map((x) => x.id), ["T3", "T5"], "Top 2 应自动排在最前面");
  assert.equal(out.topics[0].review.verdict, "KEEP_TOP2");
  assert.equal(out.topics[0].review.totalScore, 24);
  assert.match(out.topics[0].review.punchUp, /垫虚/u);
  assert.equal(out.topics[2].review.verdict, "KILL");
  assert.equal(out.metadata.storyPlanner.providerCalls, 2);

  // 选中 Top 1 进入策划单时，应自动承接加狠一刀与冷碎梗
  const planState = buildPlanStateFromTopic(out.topics[0]);
  assert.ok(planState.confirmed.some((c) => c.topic === "总编导加狠一刀" && c.statement.includes("垫虚")));
  assert.ok(planState.confirmed.some((c) => c.topic === "慢半拍冷碎梗"));
  assert.ok(planState.confirmed.some((c) => c.topic === "Q版画面爆点"));

  // Step 2 非中止偶发失败时，安全降级返回 Step 1 的原始 6 条选题
  let failCall = 0;
  const fallbackWf = new WorkflowService({
    clients: {
      Gemini: {
        async requestCompletion() {
          failCall += 1;
          if (failCall === 1) return { content: JSON.stringify({ topics: step1Topics.map((x, idx) => ({ ...x, title: `降级测试标题${idx + 1}` })) }), finishReason: "stop" };
          throw new Error("模拟盲评网络抖动");
        }
      }
    },
    stageDefaults: {
      storyPlanner: { provider: "Gemini", model: "gemini-4-argon", maxCompletionTokens: 16384 }
    },
    directorPlanLibrary: lib
  });
  const fallbackOut = await fallbackWf.createDirectorPlanTopics({
    series,
    count: 6,
    creatorContext: { fixedCharacter: "", vertical: "二次元Q版轻喜剧" }
  });
  assert.equal(fallbackOut.topics.length, 6, "Step 2 失败时不得丢弃 Step 1 成果");
  assert.equal(fallbackOut.topicReview?.enabled, false);
});
