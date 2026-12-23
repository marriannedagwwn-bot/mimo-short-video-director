import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { randomBytes } from "node:crypto";

import { DirectorPlanLibrary } from "../src/director-plan-library.js";
import {
  DirectorV7Client,
  DIRECTOR_V7_HYBRID_MODEL,
  DIRECTOR_V7_PROVIDER,
  DIRECTOR_V7_UI_MODEL,
  buildDirectorV7LibraryBundle,
  buildStage2ScopedAuthorityBlock,
  lintDirectorV7Script,
  lintDirectorV7TopicCandidate,
  parseDirectorV7Screenplay,
  stripStage1PromptMetaTags
} from "../src/director-v7-client.js";
import { buildPlanStateFromTopic } from "../public/director-plan-state.js";
import { WorkflowService } from "../src/workflow.js";
import { InputError } from "../src/validation.js";
import { ModelPipelineError } from "../src/model-errors.js";

// 已验证通过的星铁猎手之家合法反例样本（《芝麻酥：门是它堵的，路得我自己让》节选精炼版，满足全项资料库红线）
const VALID_HSR_SCREENPLAY = `**1　内　星核猎手客厅走廊口　夜　（0–18 秒）**

客厅通往厨房的门框正中间，黑猫芝麻酥四爪揣进胸口，像一块严丝合缝的黑色毛绒门墩堵死过道。
银狼单手端着空水杯停在芝麻酥鼻尖前半步，左脚试探着往门缝挪了两厘米。芝麻酥耳朵都没动，尾巴尖慢悠悠横扫过来压住银狼的拖鞋边。

> 银狼：让半步，我接完冰水就走。

芝麻酥眯起金瞳打了个哈欠，下巴往地上一贴，彻底摊成一张圆饼。银狼弯腰双手抄进猫腋下使劲往上一提，手臂绷紧两秒，芝麻酥下半身纹丝不动。

**2　内　星核猎手客厅　夜　（18–40 秒）**

星抱着半盒刚拆封的小鱼干蹲到门边，伸手指戳了戳芝麻酥圆滚滚的脸颊。

> 星：芝麻酥不让路！

银狼从口袋摸出一支激光笔在墙角晃出红点。芝麻酥眼珠跟着红点转了半圈，前爪懒洋洋伸出去把银狼掉在地上的游戏手柄勾进自己肚皮底下压住。

> 银狼：行，还学会扣押人质了是吧？

卡芙卡披着外套从书房走出来，低头看了一眼堵在门口的一人一幼崽一猫，微笑着蹲下身拍了拍芝麻酥脑袋。

> 卡芙卡：阿狼，你越跟它讲道理，它越觉得这扇门归它收过路费。

> 星：妈妈，手柄被吃了！

**3　内　星核猎手厨房门边　夜　（40–65 秒）**

刃擦着剑从阳台推门进来，目光扫过走廊口。银狼立刻指了指地上摊平的黑猫。

> 银狼：点刀哥，管管你家门神，我手柄还在它肚子底下。

刃没说话，走过去弯腰单手托住芝麻酥胸口轻轻一抄，整只黑猫像块温顺的年糕一样被他稳稳抱进臂弯。通道瞬间清空，手柄孤零零露在地板上。

> 刃：它只是嫌走廊风大。

芝麻酥趴在刃肩头，居高临下冲银狼甩了一下尾巴尖。

**4　内　星核猎手客厅　夜　（65–82 秒）**

银狼捡起手柄正要迈进厨房，刃顺手把芝麻酥放回饮水机正前方的脚垫上，转身回房。
银狼端着水杯僵在饮水机三步外，看着再次把出水口堵得严严实实的黑猫。

> 卡芙卡：看来今晚阿狼只能喝温水了，宝贝，我们去吃宵夜。

> 星：好耶，吃宵夜！

银狼举着空杯与芝麻酥对视两秒，默默转身回沙发。`;

// 原始 V7.2 失败样本回放：同时触发「200斤承重不够体型梗」「卡芙卡违规抱起芝麻酥（唯独刃抱得动）」「星说出超长成人分析句」三条 OOC 红线
const OOC_FAILURE_SAMPLE_SCREENPLAY = `**1　内　星核猎手客厅　夜　（0–22 秒）**

芝麻酥跳上客厅沙发，200斤的体重当场把沙发压得承重不够发出哀鸣。
银狼在旁边看着直摇头。

> 银狼：这猫再吃下去沙发真要塌了。

**2　内　星核猎手客厅过道　夜　（22–52 秒）**

卡芙卡走过来一把抱起芝麻酥放到餐桌旁边，顺手拍了拍手上的猫毛。

> 卡芙卡：阿狼，帮忙把新买的猫粮拿过来。

> 星：我觉得按照目前门框宽度和摩擦力系数来综合计算的话，我们应该重新规划客厅家具动线才最合理。

**3　内　星核猎手餐厅　夜　（52–75 秒）**

刃抱臂靠在墙边看着他们忙活。

> 刃：别吵它睡觉。

> 银狼：行吧行吧。`;

function seedStarRailLibrary(tmpDir) {
  const dbPath = path.join(tmpDir, "library.sqlite");
  const library = new DirectorPlanLibrary(dbPath, randomBytes(32));
  library.addSeries("星铁");
  library.save({
    series: "星铁",
    kind: "character",
    subject: "卡芙卡",
    facet: "人设与OOC红线",
    detail: "家里优雅从容的大女主妈妈；叫银狼「阿狼」，叫刃「阿刃」，叫星「宝贝」。绝不歇斯底里。",
    aliases: ["妈妈"],
    terms: ["卡芙卡"],
    alwaysInclude: true
  });
  library.save({
    series: "星铁",
    kind: "character",
    subject: "银狼",
    facet: "人设与OOC红线",
    detail: "家里网瘾游戏宅吐槽担当；叫刃「点刀哥」或「刀哥」，绝不说“代码逻辑”之类AI味口头禅。",
    aliases: ["阿狼"],
    terms: ["银狼"],
    alwaysInclude: true
  });
  library.save({
    series: "星铁",
    kind: "character",
    subject: "刃",
    facet: "人设与OOC红线",
    detail: "冷面寡言男妈妈，外冷内热；叫银狼「银狼」，叫星「阿星」，极度护短。",
    aliases: ["点刀哥", "刀哥", "阿刃"],
    terms: ["刃"],
    alwaysInclude: true
  });
  library.save({
    series: "星铁",
    kind: "character",
    subject: "星",
    facet: "人设与OOC红线",
    detail: "家里被宠的小幼崽；台词控制在3-10字幼崽短句，直球贪吃护食，严禁说成人长句分析。",
    aliases: ["阿星", "星宝", "宝贝"],
    terms: ["星"],
    alwaysInclude: true
  });
  library.save({
    series: "星铁",
    kind: "character",
    subject: "芝麻酥",
    facet: "人设与OOC红线",
    detail: "家里团宠黑猫；坚称没胖（不是200斤！），物理规则：别人抱不动，唯独刃抱得动。",
    aliases: ["黑猫"],
    terms: ["芝麻酥"],
    alwaysInclude: true
  });
  library.save({
    series: "星铁",
    kind: "setting",
    subject: "星核猎手之家",
    facet: "空间布局",
    detail: "温馨现代大平层客厅连接开放式厨房，沙发前是银狼常驻游戏茶几。",
    terms: ["客厅", "厨房"],
    alwaysInclude: true
  });
  return library;
}

async function startMockDualBrainServer(responder) {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (req.method === "GET" && url.pathname === "/v1/models") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          object: "list",
          data: [
            { id: "qwen4-director-v7-dual-brain", object: "model" },
            { id: "qwen4-director-v7-base", object: "model" },
            { id: "qwen4-director-v7-lora", object: "model" }
          ]
        })
      );
      return;
    }
    if (req.method === "POST" && url.pathname === "/v1/chat/completions") {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      requests.push(body);
      const reply = await responder(body, requests.length);

      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache"
      });
      const writeChunk = (obj) => {
        res.write(`data: ${typeof obj === "string" ? obj : JSON.stringify(obj)}\n\n`);
      };
      writeChunk({
        id: `chatcmpl-test-${requests.length}`,
        object: "chat.completion.chunk",
        choices: [{ index: 0, delta: { role: "assistant" }, finish_reason: null }]
      });
      if (reply.reasoning) {
        writeChunk({
          id: `chatcmpl-test-${requests.length}`,
          object: "chat.completion.chunk",
          choices: [{ index: 0, delta: { reasoning_content: reply.reasoning }, finish_reason: null }]
        });
      }
      const text = String(reply.content || "");
      const mid = Math.max(1, Math.floor(text.length / 2));
      for (const slice of [text.slice(0, mid), text.slice(mid)]) {
        if (!slice) continue;
        writeChunk({
          id: `chatcmpl-test-${requests.length}`,
          object: "chat.completion.chunk",
          choices: [{ index: 0, delta: { content: slice }, finish_reason: null }]
        });
      }
      writeChunk({
        id: `chatcmpl-test-${requests.length}`,
        object: "chat.completion.chunk",
        choices: [{ index: 0, delta: {}, finish_reason: reply.finishReason || "stop" }],
        usage: { prompt_tokens: 420, completion_tokens: 310, total_tokens: 730 }
      });
      writeChunk("[DONE]");
      res.end();
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    requests,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

test("lintDirectorV7Script catches replayed V7.2 OOC failure sample and passes valid counterexample", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "director-v7-lint-"));
  const library = seedStarRailLibrary(tmpDir);
  try {
    const bundle = buildDirectorV7LibraryBundle({
      library,
      series: "星铁",
      creatorContext: { fixedCharacter: "银狼，星核猎手黑客少女", vertical: "崩坏星穹铁道群像喜剧" }
    });

    const failedCheck = lintDirectorV7Script(OOC_FAILURE_SAMPLE_SCREENPLAY, {
      libraryBundle: bundle,
      creatorContext: { fixedCharacter: "银狼，星核猎手黑客少女" }
    });
    const codes = failedCheck.issues.map((i) => i.code);
    assert.ok(codes.includes("DIRECTOR_V7_WEIGHT_GIMMICK_OOC"), `expected weight OOC, got ${codes}`);
    assert.ok(codes.includes("DIRECTOR_V7_EXCLUSIVE_CARRY_OOC"), `expected exclusive carry OOC, got ${codes}`);
    assert.ok(codes.includes("DIRECTOR_V7_SPEECH_LENGTH_OOC"), `expected speech length OOC, got ${codes}`);

    const validCheck = lintDirectorV7Script(VALID_HSR_SCREENPLAY, {
      libraryBundle: bundle,
      creatorContext: { fixedCharacter: "银狼，星核猎手黑客少女" }
    });
    assert.deepEqual(validCheck.issues, []);
    assert.equal(validCheck.parsed.scenes.length, 4);
    assert.equal(validCheck.parsed.estimatedSeconds, 82);
  } finally {
    library.db?.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("WorkflowService integrates DirectorV7 Dual-Brain across topics, turn, and draft with OOC auto-repair", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "director-v7-e2e-"));
  const library = seedStarRailLibrary(tmpDir);
  let loraDraftAttempt = 0;

  const mockServer = await startMockDualBrainServer(async (body) => {
    if (body.model === "qwen4-director-v7-base") {
      assert.equal(body.chat_template_kwargs?.enable_thinking, true);
      assert.equal(body.chat_template_kwargs?.reasoning_effort, "low");
      const userPrompt = body.messages.find((m) => m.role === "user")?.content || "";
      assert.match(userPrompt, /别人抱不动，唯独刃抱得动/u);
      assert.match(userPrompt, /台词控制在3-10字幼崽短句/u);

      if (body.chat_template_kwargs?.prefill_after_think === "【导演回复】") {
        return {
          reasoning: "核对人物卡：芝麻酥堵门只有刃抱得动，星只说短句。",
          content: `【导演回复】这个切口非常准！把「芝麻酥堵死厨房门框、全员除了刃谁也挪不动」做成物理死局，最后刃顺手抱走又放回饮水机前形成二次封门，冷面反差拉满。
【拟定标题】《芝麻酥：门是它堵的，路得我自己让》
【叙事模式】dramatic
【一句话核心机制】芝麻酥揣爪堵死厨房门框且还扣押了银狼的手柄，银狼和星花式诱骗均搬不动，求助刃解围后却被刃顺手把猫放去堵死了饮水机。
【开场画面】黑猫芝麻酥像毛绒门墩一样严丝合缝堵在厨房门框正中间，银狼端着空水杯悬在半步外。
【新增拍板】
- 核心物理死局：只有刃能单手抱起芝麻酥，银狼硬搬纹丝不动
【交由导演决定】
- 中段诱骗道具：交由导演安排激光笔与手柄扣押细节
【锁定台词】
- 让半步，我接完冰水就走。
【四拍节拍预演】
1. 起手困局：芝麻酥堵死过道，银狼硬搬纹丝不动
2. 加码错位：激光笔诱骗失败反被压住游戏手柄
3. 局面失控：刃单手轻松抄起黑猫清空过道
4. 反转定格：刃顺手把猫放回饮水机正前方完成二次封门
【待确认议题】无
【追问卡】无
【就绪状态】ready_for_draft | 四拍因果链与人物红线已对齐，可直接调用 V7 台本脑生成分场剧本。`
        };
      }

      return {
        reasoning: "构思两个完全不撞题的猎手之家单集蓝图。",
        content: `【不剧透短标题】《芝麻酥：门是它堵的，路得我自己让》
【核心喜剧机制】芝麻酥揣爪堵死厨房过道，银狼使出激光笔反被扣押手柄，请刃抱走解围却换来饮水机二次封堵。
【开场 5 秒钩子】黑猫芝麻酥像黑色门墩堵死厨房门框，银狼端空水杯停在半步外。
【四拍严密因果链】
1. 银狼端杯想过门，双手硬抱芝麻酥却纹丝不动。
2. 银狼晃激光笔诱骗，芝麻酥不动窝反把地上的手柄勾进肚皮底下压死。
3. 刃路过单手把芝麻酥像年糕一样轻松抄进怀里，手柄重见天日。
4. 刃顺手把猫放到饮水机正前方的脚垫上转身回房。
【高潮反转与干脆定格】银狼端着空杯僵在被堵死的饮水机三步外，默默转身回沙发。

【不剧透短标题】《手柄少了一颗方向键》
【核心喜剧机制】银狼限定版手柄崩飞一颗键帽滚进刃的剑匣底座缝隙，银狼不敢明翻剑匣，假装帮刃擦桌子套近乎反被安排擦完三把长剑。
【开场 5 秒钩子】银狼手柄十字键空了一个洞，键帽正卡在刃膝边剑匣铜扣下。
【四拍严密因果链】
1. 银狼趴地伸指头去够剑匣底缝，刃低头看她一眼，银狼立刻改做俯卧撑。
2. 银狼端果盘献殷勤请刃起身活动，刃不动窝直接把擦剑布递给她。
3. 卡芙卡与星路过围观夸阿狼懂事，顺手把备用鞘也堆到茶几上。
4. 刃起身去阳台收衣服顺手拎起剑匣，键帽原地露在茶几垫上。
【高潮反转与干脆定格】银狼刚按回键帽，星一屁股坐过来喊「阿狼带我联机」，整只手柄再次卡死。`
      };
    }

    assert.equal(body.model, "qwen4-director-v7-lora");
    assert.equal(body.chat_template_kwargs?.enable_thinking, false);
    assert.equal(body.chat_template_kwargs?.reasoning_effort, "off");
    loraDraftAttempt += 1;
    if (loraDraftAttempt === 1) {
      return { content: OOC_FAILURE_SAMPLE_SCREENPLAY };
    }
    const retryUserPrompt = body.messages.find((m) => m.role === "user")?.content || "";
    assert.match(retryUserPrompt, /DIRECTOR_V7_EXCLUSIVE_CARRY_OOC/u);
    assert.match(retryUserPrompt, /DIRECTOR_V7_SPEECH_LENGTH_OOC/u);
    assert.match(retryUserPrompt, /DIRECTOR_V7_WEIGHT_GIMMICK_OOC/u);
    return { content: VALID_HSR_SCREENPLAY };
  });

  try {
    const v7Client = new DirectorV7Client({
      baseUrl: mockServer.baseUrl,
      apiKey: "test-key",
      baseModel: "qwen4-director-v7-base",
      loraModel: "qwen4-director-v7-lora",
      streamIdleTimeoutMs: 30_000
    });
    const health = await v7Client.checkHealth();
    assert.equal(health.reachable, true);
    assert.equal(health.modelAvailable, true);
    assert.deepEqual(health.modelIds, [DIRECTOR_V7_HYBRID_MODEL, DIRECTOR_V7_UI_MODEL]);

    let polishAttempt = 0;
    const hsrAnchor = "银狼单手端着空水杯停在芝麻酥鼻尖前半步，左脚试探着往门缝挪了两厘米。";
    const upgradedStoryText = VALID_HSR_SCREENPLAY.replace(
      hsrAnchor,
      "银狼端着空水杯哼着歌推开门，脚尖刚迈出去两厘米就贴上了堵满门框的巨型黑猫软肚皮，手里的空杯子猛地急刹停在半空。"
    );
    const parsedValid = parseDirectorV7Screenplay(VALID_HSR_SCREENPLAY, { targetDurationSeconds: 80 });
    const parsedUpgraded = parseDirectorV7Screenplay(upgradedStoryText, { targetDurationSeconds: 80 });
    const workflow = new WorkflowService({
      clients: {
        Qwen: {
          async requestCompletion(req) {
            polishAttempt += 1;
            if (polishAttempt === 1) {
              // 首轮模拟导演终审加戏不慎引入「全身变灰石化」陈旧 OOC 套路，必须被终审后 lintDirectorV7Script 拦下
              const badText = `${upgradedStoryText}\n银狼当场全身变灰石化。`;
              return {
                content: JSON.stringify({
                  storySoul: {
                    coreIntent: "银狼想喝口冰水却在芝麻酥和冷面刃之间被接力堵路的憋屈连环翻车。",
                    signatureMoment: "刃把芝麻酥从厨房门口抱走却顺手放去堵死饮水机、银狼举着空杯原地呆滞定格。"
                  },
                  creativeEdits: [
                    {
                      beatLabel: "第 1 场 · 推门撞猫急刹",
                      beforeAnchor: hsrAnchor,
                      diagnosis: "试探挪脚缺少想喝水的惯性与撞上软肚皮的触感反差。",
                      upgradePlan: "改成端空杯哼歌迈步、脚尖贴上猫肚皮后空杯猛地急刹悬停。",
                      expectedEffect: "前 3 秒就把喝水急切感与巨猫堵门的物理体积反差立住。"
                    }
                  ],
                  cuts: [],
                  auditSummary: "强化开场端杯急刹微动作",
                  title: "芝麻酥：门是它堵的，路得我自己让",
                  storyText: badText,
                  estimatedSeconds: parsedValid.estimatedSeconds,
                  suggestedFixedCharacter: "",
                  suggestedVertical: "",
                  dialogueLines: parsedUpgraded.dialogueLines,
                  aiFilledDetails: ["补充端空水杯急刹微演出"],
                  notes: [],
                  auditItems: [
                    { dimension: "首尾闭环与连续性", status: "passed", finding: "通过", action: "无须修改" },
                    { dimension: "外貌、物理设定与 OOC 红线", status: "passed", finding: "通过", action: "无须修改" },
                    { dimension: "去硬塞老梗与强行道具", status: "passed", finding: "通过", action: "无须修改" },
                    { dimension: "黄金开场与收尾节奏", status: "revised", finding: "开场推门反应偏平", action: "改为端空杯急刹贴猫肚皮" },
                    { dimension: "精简台词与视听翻译", status: "passed", finding: "通过", action: "无须修改" }
                  ]
                }),
                finishReason: "stop",
                usage: { promptTokens: 120, completionTokens: 200, totalTokens: 320 }
              };
            }
            assert.match(req.prompt, /DIRECTOR_V7_PETRIFICATION_CLICHE_OOC/u);
            return {
              content: JSON.stringify({
                storySoul: {
                  coreIntent: "银狼想喝口冰水却在芝麻酥和冷面刃之间被接力堵路的憋屈连环翻车。",
                  signatureMoment: "刃把芝麻酥从厨房门口抱走却顺手放去堵死饮水机、银狼举着空杯原地呆滞定格。"
                },
                creativeEdits: [
                  {
                    beatLabel: "第 1 场 · 推门撞猫急刹",
                    beforeAnchor: hsrAnchor,
                    diagnosis: "试探挪脚缺少想喝水的惯性与撞上软肚皮的触感反差。",
                    upgradePlan: "改成端空杯哼歌迈步、脚尖贴上猫肚皮后空杯猛地急刹悬停。",
                    expectedEffect: "前 3 秒就把喝水急切感与巨猫堵门的物理体积反差立住。"
                  }
                ],
                cuts: [],
                auditSummary: "提炼憋屈堵路戏眼，升级开场端空杯撞猫肚皮急刹微动作并守住角色红线",
                title: "芝麻酥：门是它堵的，路得我自己让",
                storyText: upgradedStoryText,
                estimatedSeconds: parsedUpgraded.estimatedSeconds,
                suggestedFixedCharacter: "",
                suggestedVertical: "",
                dialogueLines: parsedUpgraded.dialogueLines,
                aiFilledDetails: ["补充端空水杯急刹微演出"],
                notes: [],
                auditItems: [
                  { dimension: "首尾闭环与连续性", status: "passed", finding: "通过", action: "无须修改" },
                  { dimension: "外貌、物理设定与 OOC 红线", status: "passed", finding: "通过", action: "无须修改" },
                  { dimension: "去硬塞老梗与强行道具", status: "passed", finding: "通过", action: "无须修改" },
                  { dimension: "黄金开场与收尾节奏", status: "revised", finding: "开场推门反应偏平", action: "改为端空杯急刹贴猫肚皮" },
                  { dimension: "精简台词与视听翻译", status: "passed", finding: "通过", action: "无须修改" }
                ]
              }),
              finishReason: "stop",
              usage: { promptTokens: 130, completionTokens: 210, totalTokens: 340 }
            };
          }
        },
        DirectorV7: v7Client
      },
      directorPlanLibrary: library,
      stageDefaults: {
        analysis: { provider: "Qwen", model: "qwen3.7-plus", maxCompletionTokens: 16384 },
        fullStory: { provider: "Qwen", model: "qwen3.7-max", maxCompletionTokens: 32768 },
        animationPlan: { provider: "Qwen", model: "qwen3.7-max", maxCompletionTokens: 32768 },
        storyPlanner: { provider: DIRECTOR_V7_PROVIDER, model: DIRECTOR_V7_UI_MODEL, maxCompletionTokens: 16384 },
        storyPlannerReview: { provider: "Qwen", model: "qwen3.7-max", maxCompletionTokens: 32768 }
      }
    });

    // 1) 选题构思核验
    const topicsResult = await workflow.createDirectorPlanTopics({
      series: "星铁",
      count: 2,
      creatorContext: {
        fixedCharacter: "银狼，星核猎手黑客少女",
        vertical: "崩坏星穹铁道群像喜剧",
        targetDurationSeconds: 80
      }
    });
    assert.equal(topicsResult.topics.length, 2);
    assert.equal(topicsResult.topics[0].title, "芝麻酥：门是它堵的，路得我自己让");
    assert.ok(topicsResult.topics[0].cast.includes("银狼"));
    assert.equal(topicsResult.metadata.storyPlanner.provider, "DirectorV7");
    assert.equal(library.recentTopicHistory("星铁").length, 2);

    // 2) 单轮对话共创核验
    const turnResult = await workflow.createDirectorPlanTurn({
      series: "星铁",
      creatorContext: {
        fixedCharacter: "银狼，星核猎手黑客少女",
        vertical: "崩坏星穹铁道群像喜剧",
        targetDurationSeconds: 80
      },
      planState: {
        schemaVersion: "story_plan_state/1.0",
        workingTitle: "",
        narrativeMode: "",
        premise: "我想写芝麻酥堵在厨房门口不让银狼去接水",
        openingPremises: [],
        confirmed: [],
        delegated: [],
        lockedDialogue: [],
        openTopics: [],
        beatPreview: []
      },
      history: [],
      userInput: {
        freeText: "就按芝麻酥堵门、只有刃抱得动来排四拍，保留那句「让半步，我接完冰水就走。」",
        answers: []
      }
    });
    assert.equal(turnResult.planTurn.readiness.status, "ready_for_draft");
    assert.equal(turnResult.planTurn.planState.beatPreview.length, 4);
    assert.ok(turnResult.planTurn.libraryRefs.length >= 5);

    // 3) 成稿生成 + 失败样本首轮拦截 + 次轮自动修复 + 五维终审清单核验
    const draftResult = await workflow.createDirectorPlanDraft({
      series: "星铁",
      enableFinalReview: true,
      creatorContext: {
        fixedCharacter: "银狼，星核猎手黑客少女",
        vertical: "崩坏星穹铁道群像喜剧",
        targetDurationSeconds: 80
      },
      planState: {
        schemaVersion: "story_plan_state/1.0",
        workingTitle: "芝麻酥：门是它堵的，路得我自己让",
        narrativeMode: "dramatic",
        premise: "芝麻酥堵死厨房门框，只有刃抱得动，解围后却被刃顺手放去堵死了饮水机。",
        openingPremises: [],
        confirmed: [],
        delegated: [],
        lockedDialogue: ["让半步，我接完冰水就走。"],
        openTopics: [],
        beatPreview: []
      }
    });

    assert.equal(loraDraftAttempt, 2, "Stage-2 should auto-retry once after OOC lint rejection");
    assert.equal(polishAttempt, 2, "Independent director review should run and retry once after post-polish petrification redline catch");
    assert.match(draftResult.draft.storyText, /点刀哥，管管你家门神/u);
    assert.match(draftResult.draft.storyText, /贴上了堵满门框的巨型黑猫软肚皮/u);
    assert.doesNotMatch(draftResult.draft.storyText, /200斤|全身变灰石化/u);
    assert.equal(draftResult.draft.finalReview.reviewOutcome, "revised");
    assert.equal(draftResult.draft.finalReview.revisedCount, 1);
    assert.match(draftResult.draft.finalReview.storySoul.coreIntent, /憋屈连环翻车/u);
    assert.equal(draftResult.draft.finalReview.creativeEdits.length, 1);
    assert.match(draftResult.draft.initialDraft.storyText, /银狼单手端着空水杯停在芝麻酥鼻尖前半步/u);
    assert.equal(draftResult.metadata.storyPlannerReview.provider, "Qwen");

    // 4) 阶段边界与纯文本护栏核验（含禁止将 DirectorV7 设为 storyPlannerReview 冒充独立导演终审）
    assert.throws(
      () => workflow.resolveStage("storyPlannerReview", { modelOverrides: { storyPlannerReview: { provider: "DirectorV7", model: DIRECTOR_V7_UI_MODEL } } }),
      (err) => err instanceof InputError && /专用于故事规划助手/u.test(err.message)
    );
    assert.throws(
      () => workflow.resolveStage("fullStory", { modelOverrides: { fullStory: { provider: "DirectorV7", model: DIRECTOR_V7_UI_MODEL } } }),
      (err) => err instanceof InputError && /专用于故事规划助手/u.test(err.message)
    );

    const tinyPng = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    await assert.rejects(
      () =>
        workflow.createDirectorPlanDraft({
          series: "星铁",
          media: [{ id: "img_1", kind: "image", label: "参考图 1", name: "ref.png", dataUrl: tinyPng }],
          planState: turnResult.planTurn.planState
        }),
      (err) => err instanceof InputError && /纯文本/u.test(err.message)
    );
  } finally {
    await mockServer.close();
    library.db?.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("Hybrid mode (qwen4-director-v7-gemini4-hybrid) routes Stage-1 to Cloud Gemini 4 and Stage-2 exclusively to Cloud A100 V7 LoRA", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "director-v7-hybrid-"));
  const library = seedStarRailLibrary(tmpDir);
  const a100ModelsCalled = [];
  const geminiCalls = [];

  const mockA100 = await startMockDualBrainServer(async (body) => {
    a100ModelsCalled.push(body.model);
    assert.equal(body.model, "qwen4-director-v7-lora", "Hybrid mode must NEVER call slow base model on Colab A100");
    assert.equal(body.chat_template_kwargs?.enable_thinking, false);
    assert.equal(body.chat_template_kwargs?.reasoning_effort, "off");
    const prompt = body.messages.find((m) => m.role === "user")?.content || "";
    assert.match(prompt, /芝麻酥：门是它堵的，路得我自己让/u);
    assert.match(prompt, /别人抱不动，唯独刃抱得动/u);
    return { content: VALID_HSR_SCREENPLAY };
  });

  const mockGeminiClient = {
    config: {
      model: "gemini-4-neon",
      thinkingLevel: "medium",
      stages: {
        storyPlanner: { model: "gemini-4-argon", thinkingLevel: "medium" },
        storyPlannerReview: { model: "gemini-4-argon", thinkingLevel: "medium" }
      }
    },
    async requestCompletion(opts) {
      geminiCalls.push({ kind: "text", model: opts.model });
      return {
        content: `【不剧透短标题】芝麻酥：门是它堵的，路得我自己让
【核心喜剧机制】芝麻酥揣爪堵死厨房过道，银狼诱骗失败反被压住手柄，请刃解围却换来饮水机二次封堵。
【开场 5 秒钩子】黑猫芝麻酥像门墩堵死厨房门框，银狼端空水杯停在半步外。
【四拍严密因果链】
1. 起手／0-20 秒：银狼双手硬搬芝麻酥却纹丝不动。
2. 升级／20-45 秒：银狼晃激光笔诱骗，反被芝麻酥把地上的手柄勾进肚皮下扣押。
3. 干预／45-68 秒：刃走过来单手轻松抄起芝麻酥，手柄重见天日。
4. 收网／68-85 秒：刃顺手把芝麻酥放回饮水机正前方完成二次封堵。
【高潮反转与干脆定格】银狼端着空水杯僵在被堵死的饮水机前，默默转身回沙发。

【不剧透短标题】银狼：谁准你拿我的手柄垫桌脚的？
【核心喜剧机制】银狼限定手柄少了一颗键帽滚进刃的剑匣底缝，假装献殷勤擦桌套近乎反被安排擦完三把长剑。
【开场 5 秒钩子】手柄十字键空了一个洞，键帽正卡在刃膝边剑匣铜扣下。
【四拍严密因果链】
1. 起手／0-20 秒：银狼趴地伸指头去够剑匣底缝，刃低头看一眼，银狼秒改做俯卧撑。
2. 升级／20-45 秒：银狼端果盘请刃起身活动，刃不动窝直接把擦剑布递给她。
3. 干预／45-68 秒：卡芙卡与星路过夸阿狼懂事，顺手把备用剑鞘也堆上茶几。
4. 收网／68-85 秒：刃起身收衣服顺手拎走剑匣露出键帽，银狼刚按回键帽又被星一屁股坐住拉去联机。
【高潮反转与干脆定格】银狼捏着刚装好的手柄看着扑过来的星，嘴角抽搐定格。`,
        finishReason: "stop"
      };
    },
    async generateJson(opts) {
      geminiCalls.push({ schemaName: opts.responseSchema?.name || "v72_lean_topics", model: opts.model });
      if (!opts.responseSchema) {
        return {
          blueprints: [
            {
              title: "芝麻酥：门是它堵的，路得我自己让",
              mechanism: "芝麻酥揣爪堵死厨房过道，银狼诱骗失败反被压住手柄，请刃解围却换来饮水机二次封堵。",
              openingHook: "黑猫芝麻酥像门墩堵死厨房门框，银狼端空水杯停在半步外。",
              fourBeats: [
                "1. 起手／0-20 秒：银狼双手硬搬芝麻酥却纹丝不动。",
                "2. 升级／20-45 秒：银狼晃激光笔诱骗，反被芝麻酥把地上的手柄勾进肚皮下扣押。",
                "3. 干预／45-68 秒：刃走过来单手轻松抄起芝麻酥，手柄重见天日。",
                "4. 收网／68-85 秒：刃顺手把芝麻酥放回饮水机正前方完成二次封堵。"
              ],
              endingFreeze: "银狼端着空水杯僵在被堵死的饮水机前，默默转身回沙发。"
            },
            {
              title: "银狼：谁准你拿我的手柄垫桌脚的？",
              mechanism: "银狼限定手柄少了一颗键帽滚进刃的剑匣底缝，假装献殷勤擦桌套近乎反被安排擦完三把长剑。",
              openingHook: "手柄十字键空了一个洞，键帽正卡在刃膝边剑匣铜扣下。",
              fourBeats: [
                "1. 起手／0-20 秒：银狼趴地伸指头去够剑匣底缝，刃低头看一眼，银狼秒改做俯卧撑。",
                "2. 升级／20-45 秒：银狼端果盘请刃起身活动，刃不动窝直接把擦剑布递给她。",
                "3. 干预／45-68 秒：卡芙卡与星路过夸阿狼懂事，顺手把备用剑鞘也堆上茶几。",
                "4. 收网／68-85 秒：刃起身收衣服拎走剑匣露出键帽，银狼刚按回键帽又被星一屁股坐住拉去联机。"
              ],
              endingFreeze: "银狼捏着刚装好的手柄看着扑过来的星，嘴角抽搐定格。"
            }
          ]
        };
      }
      if (opts.responseSchema?.name === "director_v7_stage1_blueprint") {
        return {
          title: "芝麻酥：门是它堵的，路得我自己让",
          mechanism: "芝麻酥揣爪堵死厨房过道，银狼诱骗失败反被压住手柄，请刃解围却换来饮水机二次封堵。",
          openingHook: "黑猫芝麻酥像门墩堵死厨房门框，银狼端空水杯停在半步外。",
          fourBeats: [
            "银狼双手硬搬芝麻酥却纹丝不动。",
            "银狼晃激光笔诱骗，反被芝麻酥把地上的手柄勾进肚皮下扣押。",
            "刃走过来单手轻松抄起芝麻酥，手柄重见天日。",
            "刃顺手把芝麻酥放回饮水机正前方完成二次封堵。"
          ],
          endingFreeze: "银狼端着空水杯僵在被堵死的饮水机前，默默转身回沙发。"
        };
      }
      if (opts.responseSchema?.name === "director_plan_topics") {
        return {
          topics: [
            {
              id: "T1",
              title: "芝麻酥：门是它堵的，路得我自己让",
              tagline: "芝麻酥堵死厨房门框，只有刃抱得动",
              openingHook: "黑猫堵死厨房门框",
              coreConflict: "银狼硬搬纹丝不动，晃激光笔反被压住手柄",
              escalationSecond: "刃单手抱起解围，却顺手放回饮水机前二次封门",
              endingTwist: "银狼举着空杯默默回沙发",
              cast: ["银狼", "刃", "卡芙卡", "星", "芝麻酥"],
              estimatedSeconds: 80,
              narrativeMode: "dramatic"
            },
            {
              id: "T2",
              title: "手柄少了一颗方向键",
              tagline: "键帽滚进刃的剑匣底缝，银狼套近乎反被安排擦剑",
              openingHook: "十字键空了一个洞，键帽卡在刃膝边剑匣下",
              coreConflict: "银狼假装献殷勤想挪剑匣，反被刃递上擦剑布",
              escalationSecond: "卡芙卡与星路过把备用剑鞘也堆上桌",
              endingTwist: "刚按回键帽又被星一屁股坐住拉去联机",
              cast: ["银狼", "刃", "卡芙卡", "星"],
              estimatedSeconds: 75,
              narrativeMode: "dramatic"
            }
          ]
        };
      }
      throw new Error(`Unexpected schema: ${opts.responseSchema?.name}`);
    },
    async requestCompletion(req) {
      geminiCalls.push({ schemaName: req.responseSchema?.name, model: req.model });
      const parsed = parseDirectorV7Screenplay(VALID_HSR_SCREENPLAY, { targetDurationSeconds: 80 });
      return {
        content: JSON.stringify({
          storySoul: {
            coreIntent: "银狼想接杯冰水却被巨猫芝麻酥与冷面刃接力封门的日常憋屈。",
            signatureMoment: "刃把芝麻酥从门框抱走却顺手放去堵死饮水机、银狼举着空水杯定格。"
          },
          creativeEdits: [],
          cuts: [],
          auditSummary: "初稿四场节奏紧凑、人物反差到位，原样保留。",
          title: "芝麻酥：门是它堵的，路得我自己让",
          storyText: VALID_HSR_SCREENPLAY,
          estimatedSeconds: parsed.estimatedSeconds,
          suggestedFixedCharacter: "",
          suggestedVertical: "",
          dialogueLines: parsed.dialogueLines,
          aiFilledDetails: [],
          notes: [],
          auditItems: [
            { dimension: "首尾闭环与连续性", status: "passed", finding: "通过", action: "无须修改" },
            { dimension: "外貌、物理设定与 OOC 红线", status: "passed", finding: "通过", action: "无须修改" },
            { dimension: "去硬塞老梗与强行道具", status: "passed", finding: "通过", action: "无须修改" },
            { dimension: "黄金开场与收尾节奏", status: "passed", finding: "通过", action: "无须修改" },
            { dimension: "精简台词与视听翻译", status: "passed", finding: "通过", action: "无须修改" }
          ]
        }),
        finishReason: "stop",
        usage: { promptTokens: 100, completionTokens: 150, totalTokens: 250 }
      };
    }
  };

  try {
    const v7Client = new DirectorV7Client({
      baseUrl: mockA100.baseUrl,
      model: DIRECTOR_V7_HYBRID_MODEL,
      loraModel: "qwen4-director-v7-lora"
    });
    const workflow = new WorkflowService({
      clients: {
        Gemini: mockGeminiClient,
        DirectorV7: v7Client
      },
      directorPlanLibrary: library,
      stageDefaults: {
        storyPlanner: { provider: DIRECTOR_V7_PROVIDER, model: DIRECTOR_V7_HYBRID_MODEL, maxCompletionTokens: 16384 },
        storyPlannerReview: { provider: "Gemini", model: "gemini-4-argon", thinkingLevel: "medium", maxCompletionTokens: 32768 }
      }
    });

    // 1) 刷选题完全走云端 Gemini 4（秒回，零 A100 调用）
    const topicsRes = await workflow.createDirectorPlanTopics({
      series: "星铁",
      count: 2,
      creatorContext: { fixedCharacter: "银狼，星核猎手黑客少女", vertical: "群像喜剧" }
    });
    assert.equal(topicsRes.topics.length, 2);
    assert.equal(topicsRes.metadata.storyPlanner.provider, "Gemini");
    assert.equal(topicsRes.metadata.storyPlanner.hybridMode, DIRECTOR_V7_HYBRID_MODEL);
    assert.equal(a100ModelsCalled.length, 0, "Topics must not touch Colab A100 in hybrid mode");

    // 2) 一句话散想法直接出成稿：Gemini 4 出四拍蓝图 -> Colab A100 V7 LoRA 出分场剧本
    const draftRes = await workflow.createDirectorPlanDraft({
      series: "星铁",
      enableFinalReview: true,
      creatorContext: { fixedCharacter: "银狼，星核猎手黑客少女", vertical: "群像喜剧", targetDurationSeconds: 80 },
      planState: {
        schemaVersion: "story_plan_state/1.0",
        workingTitle: "",
        narrativeMode: "dramatic",
        premise: "芝麻酥堵在厨房门口不让银狼去接水",
        openingPremises: [],
        confirmed: [],
        delegated: [],
        lockedDialogue: ["让半步，我接完冰水就走。"],
        openTopics: [],
        beatPreview: []
      }
    });
    assert.deepEqual(a100ModelsCalled, ["qwen4-director-v7-lora"]);
    assert.ok(geminiCalls.some((c) => c.schemaName === "director_v7_stage1_blueprint" && c.model === "gemini-4-argon"));
    assert.equal(draftRes.draft.metadata, undefined);
    assert.equal(draftRes.metadata.storyPlanner.model, DIRECTOR_V7_HYBRID_MODEL);
    assert.equal(draftRes.metadata.storyPlanner.stage1Provider, "Gemini");
    assert.match(draftRes.draft.storyText, /点刀哥，管管你家门神/u);

    // 3) 若未配 GEMINI_API_KEY 则显式报 InputError，绝不静默退回慢速模型
    const noGeminiWorkflow = new WorkflowService({
      clients: { DirectorV7: v7Client },
      directorPlanLibrary: library,
      stageDefaults: {
        storyPlanner: { provider: DIRECTOR_V7_PROVIDER, model: DIRECTOR_V7_HYBRID_MODEL, maxCompletionTokens: 16384 }
      }
    });
    await assert.rejects(
      () => noGeminiWorkflow.createDirectorPlanTopics({ series: "星铁", count: 2 }),
      (err) => err instanceof InputError && /GEMINI_API_KEY/u.test(err.message)
    );
  } finally {
    await mockA100.close();
    library.db?.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("DirectorV7 throws explicit ModelPipelineError instead of masking failure when both Stage-2 attempts violate OOC", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "director-v7-exhaust-"));
  const library = seedStarRailLibrary(tmpDir);
  const mockServer = await startMockDualBrainServer(async () => ({
    content: OOC_FAILURE_SAMPLE_SCREENPLAY
  }));

  try {
    const v7Client = new DirectorV7Client({ baseUrl: mockServer.baseUrl });
    const workflow = new WorkflowService({
      clients: { DirectorV7: v7Client },
      directorPlanLibrary: library,
      stageDefaults: {
        storyPlanner: { provider: DIRECTOR_V7_PROVIDER, model: DIRECTOR_V7_UI_MODEL, maxCompletionTokens: 16384 }
      }
    });

    await assert.rejects(
      () =>
        workflow.createDirectorPlanDraft({
          series: "星铁",
          creatorContext: { fixedCharacter: "银狼，星核猎手黑客少女", vertical: "群像喜剧" },
          planState: {
            schemaVersion: "story_plan_state/1.0",
            workingTitle: "测试持续违规",
            narrativeMode: "dramatic",
            premise: "测试持续 OOC 不静默降级",
            openingPremises: [],
            confirmed: [],
            delegated: [],
            lockedDialogue: [],
            openTopics: [],
            beatPreview: [
              { order: 1, label: "第一拍", summary: "起手", status: "confirmed", approxSeconds: 20 },
              { order: 2, label: "第二拍", summary: "升级", status: "confirmed", approxSeconds: 20 },
              { order: 3, label: "第三拍", summary: "失控", status: "confirmed", approxSeconds: 20 }
            ]
          }
        }),
      (err) => err instanceof ModelPipelineError && err.code === "STAGE_CONTRACT_EXHAUSTED"
    );
    assert.equal(mockServer.requests.length, 3, "Stage-2 should retry up to 3 attempts before failing closed");
  } finally {
    await mockServer.close();
    library.db?.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("Hybrid cross-stage prompts eliminate 2-3 person turn conflict, reconstruct 5-section blueprint, and unify canonical character names", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "director-v7-conflict-audit-"));
  const library = seedStarRailLibrary(tmpDir);
  library.setStyleBible({
    series: "星铁",
    styleBible: {
      presetId: "comedy-contrast-45ep",
      title: "45 集高反差轻喜剧圣经",
      content: "单集普遍为 65–257 秒，通常包含 2–10 个分场，每场 15–45 秒。",
      enabled: true
    }
  });
  library.save({
    series: "星铁",
    kind: "character",
    subject: "刃",
    facet: "默认形象",
    detail: "黑发红眸高挑成年男性，居家穿深色系带衬衫与黑色围裙"
  });

  const geminiPrompts = [];
  let stage2CapturedPrompt = "";
  const mockA100 = await startMockDualBrainServer(async (body) => {
    stage2CapturedPrompt = body.messages.find((m) => m.role === "user")?.content || "";
    return {
      content: `**1　内　星核猎手客厅　夜　（0–22 秒）**
客厅暖黄落地灯下，透明钢化玻璃电子秤摆在地毯正中央，屏幕红光疯狂闪烁后熄灭。
星宝蹲在电子秤旁好奇地戳了戳碎出蛛网纹的玻璃面板，黑猫芝麻酥四爪揣进胸口稳稳趴在秤盘正中间，尾巴尖悠闲地扫了扫地面。
银狼盘腿坐在沙发扶手上举着手机镜头对准秤盘，刃系着黑色围裙端着擦干的马克杯从厨房门框走出来。
> 星宝：二舅，秤裂啦！
> 银狼：星宝，别碰秤，小心被刀哥连人带秤一起灭口。
> 刃：秤老化了，受潮就会裂。

**2　内　星核猎手客厅　夜　（22–52 秒）**
刃放下马克杯，弯腰单手轻松把芝麻酥抄进臂弯里，低头用手指顺了顺猫下巴。
趁银狼低头检查刚拍的照片，刃面不改色地伸出右脚，把碎裂的电子秤往茶几与沙发底下的阴影缝隙里平推过去。
沙发底木框太矮，电子秤卡在半路发出一声闷响，崩出一截银色金属弹簧沿着木地板一路叮当滚向玄关。
> 刃：换季掉毛蓬松，一点没胖。
> 银狼：点刀哥，沙发底都卡住塞不进去了，弹簧飞了！

**3　内　星核猎手玄关　夜　（52–82 秒）**
玄关门锁轻响，卡芙卡披着大衣推门走进来，高跟鞋尖正好轻轻抵住那截滚过来的电子秤弹簧。
卡芙卡弯腰捏起弹簧对着灯光看了一眼，又抬头看向客厅中央抱着肥猫一动不动的刃，唇角弯起温和笑意。
> 卡芙卡：阿刃，明早六点，陪咪咪去楼下花园跑三圈。
刃抱着芝麻酥僵在原地，一滴冷汗顺着下颌滑落，客厅只剩芝麻酥响亮的呼噜声。`
    };
  });

  const mockGeminiClient = {
    async generateJson(opts) {
      geminiPrompts.push({
        schemaName: opts.responseSchema?.name,
        systemPrompt: opts.systemPrompt || "",
        prompt: opts.prompt || ""
      });
      if (!opts.responseSchema || opts.responseSchema?.name === "director_v7_stage1_topics") {
        return {
          blueprints: [
            {
              title: "刃：只是换季掉毛，一点没胖",
              mechanism: "刃坚称芝麻酥没胖并偷偷销毁碎裂体重秤，结果弹簧滚到刚进门的卡芙卡脚边",
              openingHook: "电子秤钢化玻璃啪地裂出蛛网纹，芝麻酥淡定舔爪",
              fourBeats: [
                "1. 起手／0-20秒：星蹲在碎秤旁惊呼，刃面不改色宣布秤老化了。",
                "2. 升级／20-45秒：银狼掏手机拍照取证，刃单手抱猫用脚把碎秤踢进沙发底。",
                "3. 破防／45-65秒：沙发底空间太窄把秤弹了出来，弹簧一路滚向玄关。",
                "4. 收网／65-82秒：卡芙卡推门踩住弹簧，温柔安排刃明早六点陪猫晨跑。"
              ],
              endingFreeze: "刃抱猫石化定格在客厅中央，额角滑下一滴冷汗。"
            },
            {
              title: "银狼：这局打完我就去洗碗",
              mechanism: "银狼用联机当借口逃避洗碗，结果匹配到的队友正是厨房里的卡芙卡",
              openingHook: "水槽堆满碗碟，银狼缩在沙发角落疯狂按手柄",
              fourBeats: [
                "1. 起手／0-20秒：银狼向星谎称打生死晋级赛绝不能停。",
                "2. 升级／20-45秒：刃路过冷淡提醒厨房没动静，银狼继续立Flag。",
                "3. 破防／45-65秒：游戏语音里传来熟悉的温柔女声点名阿狼。",
                "4. 收网／65-82秒：卡芙卡擦着手走出厨房举起平板结算界面。"
              ],
              endingFreeze: "银狼手柄啪嗒掉地，头顶飘出小白魂静止定格。"
            }
          ]
        };
      }
      if (opts.responseSchema?.name === "director_v7_stage1_turn") {
        return {
          reply: "已按要求锁定卡芙卡玄关踩住弹簧的收网动作，保持 4 人 1 猫群像博弈节奏。",
          workingTitle: "刃：只是换季掉毛，一点没胖",
          narrativeMode: "dramatic",
          mechanism: "刃坚称芝麻酥没胖并踢藏碎秤，弹簧滚到玄关被卡芙卡当场截获",
          openingHook: "电子秤钢化玻璃裂出蛛网纹，芝麻酥稳坐秤盘中央",
          newConfirmed: ["玄关道具回收：碎秤飞出的弹簧滚到卡芙卡脚边"],
          delegated: [],
          lockedDialogue: [],
          fourBeats: [
            "极速立钩：星指出秤裂了，刃面无表情坚称秤老化",
            "错位起势：银狼拍照拆台，刃抱猫把碎秤踢进沙发底",
            "升级拉扯：碎秤卡住弹飞出金属弹簧滚向玄关",
            "回旋镖收网：卡芙卡推门踩住弹簧温柔排班晨跑，刃冷汗石化"
          ],
          openTopics: [],
          questions: [],
          readinessStatus: "ready_for_draft",
          readinessSummary: "四拍因果链已锁定"
        };
      }
      throw new Error(`Unexpected schema: ${opts.responseSchema?.name}`);
    },
    async requestCompletion(req) {
      const m = req.prompt.match(/"storyText":\s*"((?:\\.|[^"\\])*)"/u);
      const draftStory = m ? JSON.parse(`"${m[1]}"`) : "";
      const suggCharMatch = req.prompt.match(/"suggestedFixedCharacter":\s*"((?:\\.|[^"\\])*)"/u);
      const suggVertMatch = req.prompt.match(/"suggestedVertical":\s*"((?:\\.|[^"\\])*)"/u);
      const parsed = parseDirectorV7Screenplay(draftStory, { targetDurationSeconds: 80 });
      return {
        content: JSON.stringify({
          storySoul: {
            coreIntent: "刃死不承认芝麻酥吃胖压裂电子秤，偷偷踢藏碎秤却被弹出的弹簧在玄关出卖。",
            signatureMoment: "卡芙卡推门高跟鞋精准踩住滚来的金属弹簧，微笑给一人一猫排班晨跑。"
          },
          creativeEdits: [],
          cuts: [],
          auditSummary: "四拍回旋镖严丝合缝，原样保留。",
          title: "刃：只是换季掉毛，一点没胖",
          storyText: draftStory,
          estimatedSeconds: parsed.estimatedSeconds,
          suggestedFixedCharacter: suggCharMatch ? JSON.parse(`"${suggCharMatch[1]}"`) : "",
          suggestedVertical: suggVertMatch ? JSON.parse(`"${suggVertMatch[1]}"`) : "",
          dialogueLines: parsed.dialogueLines,
          aiFilledDetails: [],
          notes: [],
          auditItems: [
            { dimension: "首尾闭环与连续性", status: "passed", finding: "通过", action: "无须修改" },
            { dimension: "外貌、物理设定与 OOC 红线", status: "passed", finding: "通过", action: "无须修改" },
            { dimension: "去硬塞老梗与强行道具", status: "passed", finding: "通过", action: "无须修改" },
            { dimension: "黄金开场与收尾节奏", status: "passed", finding: "通过", action: "无须修改" },
            { dimension: "精简台词与视听翻译", status: "passed", finding: "通过", action: "无须修改" }
          ]
        }),
        finishReason: "stop",
        usage: { promptTokens: 100, completionTokens: 160, totalTokens: 260 }
      };
    }
  };

  try {
    const v7Client = new DirectorV7Client({
      baseUrl: mockA100.baseUrl,
      model: DIRECTOR_V7_HYBRID_MODEL,
      loraModel: "qwen4-director-v7-lora"
    });
    const workflow = new WorkflowService({
      clients: { Gemini: mockGeminiClient, DirectorV7: v7Client },
      directorPlanLibrary: library,
      stageDefaults: {
        storyPlanner: { provider: DIRECTOR_V7_PROVIDER, model: DIRECTOR_V7_HYBRID_MODEL, maxCompletionTokens: 16384 },
        storyPlannerReview: { provider: "Gemini", model: "gemini-4-argon", thinkingLevel: "medium", maxCompletionTokens: 32768 }
      }
    });

    const topicsRes = await workflow.createDirectorPlanTopics({
      series: "星铁",
      count: 2,
      creatorContext: { fixedCharacter: "", vertical: "" }
    });
    const pickedCard = topicsRes.topics[0];
    assert.equal(pickedCard.codaPunch, undefined, "V7.2 topic card must not synthesize duplicate codaPunch");
    const planStateFromCard = buildPlanStateFromTopic(pickedCard);

    const turnRes = await workflow.createDirectorPlanTurn({
      series: "星铁",
      creatorContext: { fixedCharacter: "", vertical: "" },
      planState: planStateFromCard,
      history: [],
      userInput: { freeText: "让碎秤飞出一根弹簧滚到卡芙卡脚边收尾", answers: [] }
    });
    const turnCall = geminiPrompts.find((p) => p.schemaName === "director_v7_stage1_turn");
    assert.ok(turnCall, "Hybrid turn should call Gemini with director_v7_stage1_turn schema");
    assert.match(turnCall.systemPrompt, /2–4 名角色/u);
    assert.match(turnCall.systemPrompt, /喜剧欲望因果链/u);
    assert.match(turnCall.systemPrompt, /功能道具不超过 2 件/u);
    assert.match(turnCall.systemPrompt, /严禁连续 15 秒以上/u);
    assert.match(turnCall.systemPrompt, /0 秒直入对峙结果态/u);
    assert.match(turnCall.systemPrompt, /严禁设计依赖多部件精密机械物理联动/u);
    assert.match(turnCall.systemPrompt, /严禁编造「高频率肌肉热身」/u);
    assert.doesNotMatch(turnCall.systemPrompt, /至少 4 名角色/u);
    assert.doesNotMatch(turnCall.systemPrompt, /自然选用最多 1 件原生小物件/u);
    assert.doesNotMatch(turnCall.systemPrompt, /具体家具哪一侧几步远/u);
    assert.match(turnCall.prompt, /"reply":/u, "Prompt itself must specify explicit JSON keys because GeminiClient only sets responseMimeType=application/json");
    assert.match(turnCall.prompt, /"fourBeats":/u);
    assert.doesNotMatch(turnCall.systemPrompt, /2–3 位核心人物/u);
    assert.doesNotMatch(turnCall.prompt, /65–257 秒/u);
    assert.equal(turnRes.planTurn.readiness.status, "ready_for_draft");

    const draftRes = await workflow.createDirectorPlanDraft({
      series: "星铁",
      enableFinalReview: true,
      creatorContext: { fixedCharacter: "", vertical: "" },
      planState: turnRes.planTurn.planState
    });
    assert.match(stage2CapturedPrompt, /【高潮反转与干脆定格】/u);
    assert.match(stage2CapturedPrompt, /共 3–4 场，最多不超过 5 场/u);
    assert.match(stage2CapturedPrompt, /玄关道具回收/u, "Genuine user confirmed item must be preserved");
    assert.doesNotMatch(stage2CapturedPrompt, /尾声二次暴击/u);
    assert.doesNotMatch(stage2CapturedPrompt, /65–257 秒/u);

    assert.match(draftRes.draft.storyText, /星蹲在电子秤旁/u);
    assert.match(draftRes.draft.storyText, /> 星：二舅，秤裂啦！/u);
    assert.match(draftRes.draft.storyText, /> 银狼：星宝，别碰秤/u);
    assert.match(draftRes.draft.suggestedFixedCharacter, /^刃，黑发红眸高挑成年男性/u);
    assert.equal(draftRes.draft.styleBible?.presetId, "comedy-contrast-45ep");
  } finally {
    await mockA100.close();
    library.db?.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("Hybrid turn replays missing-reply JSON key failure sample and recovers via explicit JSON-key retry prompt", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "director-v7-turn-json-replay-"));
  const library = seedStarRailLibrary(tmpDir);
  let turnCalls = 0;
  const capturedPrompts = [];
  const mockGemini = {
    async generateJson(opts) {
      turnCalls += 1;
      capturedPrompts.push(opts.prompt);
      if (turnCalls === 1) {
        // 原始失败样本回放：模型未收到 wire responseSchema 时自造中文键名导致缺少 reply
        return {
          导演回复: "银狼拿逗猫棒打发星去找芝麻酥，结果逗猫棒把芝麻酥引来压塌了银狼的键盘！",
          拟定标题: "银狼：这局打完小姨就陪你"
        };
      }
      return {
        reply: "这个开局特别贴银狼的网瘾小姨人设！银狼随手塞一根逗猫棒打发星去找芝麻酥，结果星挥着逗猫棒一路把重型坦克芝麻酥引上了银狼的电脑桌，一屁股坐死她的闪现键。",
        workingTitle: "银狼：拿去跟咪咪玩，别挡我屏幕",
        narrativeMode: "dramatic",
        mechanism: "银狼打团战敷衍带娃，用逗猫棒把星支走找芝麻酥，反把芝麻酥精准引上自己电脑桌压死键盘，还引来刃护猫与卡芙卡查岗",
        openingHook: "星双手扒着银狼电竞椅扶手眼巴巴晃悠，银狼头也不回从笔筒抽出一根羽毛逗猫棒塞过去",
        newConfirmed: ["核心道具回旋镖：银狼塞给星打发时间的逗猫棒反把芝麻酥引回电脑桌"],
        delegated: [],
        lockedDialogue: [],
        fourBeats: [
          "起手困局：星求银狼陪玩，银狼团战正紧随手塞逗猫棒打发她去找芝麻酥",
          "加码错位：芝麻酥平时懒得动，偏偏被星晃动的羽毛勾起捕猎本能一路狂追",
          "局面失控：星嫌猫追太快躲回银狼椅子后，芝麻酥腾空跃上电脑桌压死键盘，刃进屋只心疼猫爪有没有硌着",
          "反转定格：屏幕弹出团灭黑屏与卡芙卡游戏内语音点名，银狼顶着小白魂石化定格"
        ],
        openTopics: [],
        questions: [],
        readinessStatus: "ready_for_draft",
        readinessSummary: "四拍回旋镖与 4 人 1 猫交锋已就绪"
      };
    }
  };

  try {
    const workflow = new WorkflowService({
      clients: { Gemini: mockGemini, DirectorV7: new DirectorV7Client({}) },
      directorPlanLibrary: library,
      stageDefaults: {
        storyPlanner: { provider: DIRECTOR_V7_PROVIDER, model: DIRECTOR_V7_HYBRID_MODEL, maxCompletionTokens: 16384 }
      }
    });

    const res = await workflow.createDirectorPlanTurn({
      series: "星铁",
      creatorContext: { fixedCharacter: "星", vertical: "二次元游戏同人日常动画" },
      planState: {
        schemaVersion: "story_plan_state/1.0",
        workingTitle: "",
        narrativeMode: "",
        premise: "",
        openingPremises: [],
        confirmed: [],
        delegated: [],
        lockedDialogue: [],
        openTopics: [],
        beatPreview: []
      },
      history: [],
      userInput: {
        freeText: "星想找小姨陪他一起玩，银狼在打电脑游戏，最后给了一个逗猫棒让他去找芝麻酥玩去",
        answers: []
      }
    });

    assert.equal(turnCalls, 2);
    assert.match(capturedPrompts[0], /"reply":/u);
    assert.match(capturedPrompts[1], /顶层必须包含非空字符串 "reply"/u);
    assert.equal(res.planTurn.readiness.status, "ready_for_draft");
    assert.equal(res.planTurn.planState.beatPreview.length, 4);
    assert.match(res.planTurn.reply, /逗猫棒/u);
  } finally {
    library.db?.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

// 2026-12-14 真实线上哥伦比娅失败样本原样回放（6 场碎切 + 漏掉「不准离开椅子」规矩载体 + 爱诺客厅→厨房→客厅瞬移 + 跨集照搬 ep03 菲林斯「今天的参观到此为止吧」）
const COLUMBINA_REAL_FAILURE_SCREENPLAY = `**1　内　客厅　夜　（0–20 秒）**

近景，木桌上摆着一盘刚裱好奶油的草莓蛋糕，旁边坐着乖巧的哥伦比娅。菈乌玛站在桌前，神情严肃地按住哥伦比娅的双肩。

> 菈乌玛：草莓蛋糕要等奶油定型之后才能动哦。

哥伦比娅眨眨眼，乖巧点头。

> 哥伦比娅：嗯。

> 菈乌玛：记住了吗？

> 哥伦比娅：记住了。

菈乌玛松手，转身走向画面右侧。

> 菈乌玛：我去找找伊涅芙，回来再陪你玩。

菈乌玛走后，哥伦比娅低头盯着蛋糕，头顶弹出极简思考气泡：左边画一把木椅，中间画一条虚线连接哥伦比娅的屁股，右边画木椅直接贴在屁股上。

> 哥伦比娅：嗯……

哥伦比娅起身，双手牢牢扣住木椅两侧扶手，像背龟壳一样把椅子顶在屁股上，撅着屁股一步一步蹭向餐桌。

**2　内　客厅　夜　（20–45 秒）**

客厅全景。哥伦比娅正背着木椅慢慢挪到餐桌旁，刚把椅腿落地，左侧半开的窗户传来动静。爱诺扒着窗框探出脑袋，两眼放光。

> 爱诺：哥伦比娅，帮我拿一下桌上的草莓蛋糕好不好？

哥伦比娅回头愣住，头顶冒出白色问号气泡。

> 哥伦比娅：嗯？

爱诺咧嘴一笑，翻身钻进窗户，轻手轻脚绕到哥伦比娅背后，双手抵住木椅靠背猛地一推。

> 爱诺：嘿嘿嘿。

木椅滑过地板发出摩擦声，哥伦比娅双脚悬空蹬了两下，整个人连同背上的椅子被一路推到蛋糕盘前。

**3　内　厨房　夜　（45–52 秒）**

厨房内，伊涅芙拿着平板认真记录，爱诺从画面左侧探头进来。

> 伊涅芙：根据统计，年幼的人类平均每五分钟就会提出一个问题，但其中只有百分之二是在询问知识。

> 爱诺：嗯嗯，那剩下百分之九十八呢？

> 伊涅芙：百分之九十八都是在要求陪伴。

爱诺眼睛一亮，转身跑出画面。伊涅芙刚要继续往下念，鼻子抽动了一下，眼神突然凝固。

> 伊涅芙：诶？不对……

**4　内　客厅　夜　（52–68 秒）**

客厅餐桌旁，爱诺举着叉子喂哥伦比娅。哥伦比娅张嘴咬下叉子上的草莓，爱诺顺势把整个顶层大草莓塞进她嘴里。哥伦比娅鼓着腮帮子，头顶冒出金色星星气泡，幸福眯眼咀嚼。

走廊视角，菲林斯端着一杯红茶缓缓推开房门，正好目睹这一幕，停下脚步微微挑眉。

> 菲林斯：嗯？

切回厨房，伊涅芙满脸震惊，鼻尖飘着草莓香气，急匆匆冲向门口。

**5　内　厨房　夜　（68–73 秒）**

厨房内，菈乌玛站在灶台前，双手合十放在胸前，闭眼深吸一口气，神情紧张又虔诚。

> 菈乌玛：呼……希望哥伦比亚乖一点……

菈乌玛转身快步朝门外走去。

**6　内　客厅　夜　（73–85 秒）**

客厅全景。菈乌玛推开房门走进来，视线落在餐桌上——原本堆满草莓蛋糕的盘子此刻空空荡荡。坐在木椅上的哥伦比娅嘴角沾满白色奶油，正一脸满足地舔着嘴唇，双手依然稳稳扶着椅背。

菈乌玛瞬间僵住，瞳孔缩成空白圆圈，周身泛起蓝紫色阴影。

菲林斯端着茶杯走到餐桌旁，微笑着将杯子轻轻放下。他伸手一手夹起哥伦比娅，一手夹起爱诺，大步朝门外走去。

> 菲林斯：好了小朋友们，今天的参观到此为止吧。

两人被夹在菲林斯腋下悬空带走。哥伦比娅双腿悬在半空，双手依然死死抱着木椅腿，淡定咽下最后一口草莓。`;

// 对应的合法反例：4 场紧凑闭环、第 1 场明确立下「不准离开这张木椅」字面规矩、爱诺全程留在客厅零瞬移、结尾原创台词回收「没离开椅子」
const VALID_COLUMBINA_REPAIRED_SCREENPLAY = `**1　内　客厅　夜　（0–16 秒）**

原木餐桌上摆着刚裱好雪白奶油的草莓蛋糕。哥伦比娅端坐在离桌两步远的扶手木椅上，菈乌玛双手按住她的肩膀郑重叮嘱。

> 菈乌玛：草莓蛋糕要等奶油定型才能吃，在那之前绝对不准离开这张木椅哦。

> 哥伦比娅：嗯，记住了。

菈乌玛松手推开右侧房门走出客厅。门刚合上，哥伦比娅盯着蛋糕眨眨眼，头顶弹出极简气泡：木椅贴在屁股上画着等号。她双手向后反扣住木椅扶手，像背龟壳一样顶着木椅撅屁股一步步蹭向餐桌。

**2　内　客厅　夜　（16–36 秒）**

哥伦比娅背着木椅刚蹭到桌沿半步外卡住，左侧半开的木窗传来敲击声，爱诺扒着窗框探出脑袋两眼放光。

> 爱诺：哥伦比娅，分我一口草莓蛋糕当发明燃料好不好？

> 哥伦比娅：不能下椅子。

爱诺咧嘴一笑翻窗跳进客厅，绕到木椅背后双手抵住椅背用力一推，连人带椅把双脚悬空的哥伦比娅精准推到蛋糕盘正前方，拿起甜品叉喂她一口咬下顶层大草莓。

**3　内　厨房门口　夜　（36–50 秒）**

厨房料理台前，伊涅芙正端着平板核对本周控糖记录，菈乌玛在旁边双手合十轻声祈祷。

> 菈乌玛：呼，这次把椅子摆那么远，哥伦比娅一定乖乖坐着呢。

一缕甜腻草莓奶油香顺着门缝飘进厨房，伊涅芙鼻尖微动，划屏幕的手指骤然停住。

> 伊涅芙：空气糖分浓度异常，客厅有情况。

两人一前一后快步推门冲向客厅。

**4　内　客厅　夜　（50–68 秒）**

房门推开，餐桌中央只剩一只粘着奶油擦痕的空瓷盘。哥伦比娅鼓着沾满奶油的腮帮子，屁股严丝合缝贴在木椅坐垫上。菈乌玛瞳孔骤缩成空白圆圈，原地石化。

端着红茶路过门口的菲林斯微笑着走进来放下茶杯，弯腰一手夹起爱诺、一手夹起哥伦比娅往外走。哥伦比娅双腿悬空，双手依然死死抱紧木椅两条椅腿把整把椅子一起带离地面。

> 菲林斯：甜点时间结束，两位小馋猫该去刷牙了。

> 哥伦比娅：嗯，没下椅子。

门口赶到的伊涅芙看着连人带椅悬空的画面，双眼变成空白圆圈滋滋冒出蓝电火花，干脆定格。`;

test("replays 2026-12-14 Columbina real failure sample (6-scene bloat, missing chair rule anchor, Aino room teleport, ep03 verbatim line plagiarism) and verifies WorkflowService auto-repair + valid counterexample", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "director-v7-columbina-replay-"));
  const dbPath = path.join(tmpDir, "library.sqlite");
  const library = new DirectorPlanLibrary(dbPath, randomBytes(32));
  library.addSeries("原神");
  for (const [subject, detail] of [
    ["哥伦比娅", "天然黑吃货破防大师，台词控制在10字以内短句，专钻字面规则漏洞。"],
    ["菈乌玛", "温柔操心家长，习惯祈祷幼崽乖巧，发现灾难现场瞬间瞳孔变空白圆圈石化。"],
    ["爱诺", "行动力极强的发明家小魔丸，常翻窗串门找哥伦比娅合谋。"],
    ["伊涅芙", "理性机械看护，冷静科普控糖数据，超纲时漏电宕机。"],
    ["菲林斯", "松弛端茶长辈，微笑控场兜底。"]
  ]) {
    library.save({
      series: "原神",
      kind: "character",
      subject,
      facet: "人设与OOC红线",
      detail,
      alwaysInclude: true
    });
  }

  const realPlanState = {
    schemaVersion: "story_plan_state/1.0",
    workingTitle: "哥伦比娅：不许下椅子，那就带着椅子吧",
    narrativeMode: "dramatic",
    premise: "三重错位叠加：一是家长『草莓蛋糕放干前绝对不准离开这张椅子』的字面防偷吃规矩，撞上小魔丸『把椅子绑在屁股上挪走就不算离开』的钻漏洞逻辑；二是搭档翻窗合谋推椅移动；三是家长推门撞见空盘而罪魁祸首至今没下椅子。",
    openingPremises: [],
    confirmed: [
      { id: "D1", topic: "出镜角色", statement: "哥伦比娅、菈乌玛、爱诺、伊涅芙、菲林斯" },
      { id: "D2", topic: "起手（0–16 秒）", statement: "菈乌玛叮嘱哥伦比娅『奶油定型前绝对不准离开这张木椅』后去厨房，哥伦比娅反扣扶手背椅挪向餐桌。" }
    ],
    delegated: [],
    lockedDialogue: [],
    openTopics: [],
    beatPreview: [
      { order: 1, label: "起手", summary: "菈乌玛叮嘱『奶油定型前绝对不准离开这张木椅』，哥伦比娅背起木椅挪动", status: "confirmed", approxSeconds: 16 },
      { order: 2, label: "升级", summary: "爱诺翻窗进屋从后面把连人带椅的哥伦比娅推到蛋糕前投喂", status: "confirmed", approxSeconds: 20 },
      { order: 3, label: "破防", summary: "厨房里伊涅芙闻到草莓味与菈乌玛冲向客厅", status: "confirmed", approxSeconds: 14 },
      { order: 4, label: "收网", summary: "推门见空盘石化，菲林斯夹走两人时哥伦比娅死抱木椅腿说没下椅子", status: "confirmed", approxSeconds: 18 }
    ]
  };

  let stage2Calls = 0;
  let retryPrompt = "";
  const mockServer = await startMockDualBrainServer(async (body) => {
    stage2Calls += 1;
    if (stage2Calls === 1) {
      return { content: COLUMBINA_REAL_FAILURE_SCREENPLAY };
    }
    retryPrompt = body.messages.find((m) => m.role === "user")?.content || "";
    return { content: VALID_COLUMBINA_REPAIRED_SCREENPLAY };
  });

  try {
    const bundle = buildDirectorV7LibraryBundle({
      library,
      series: "原神",
      creatorContext: { fixedCharacter: "哥伦比娅", vertical: "原神二次元群像日常冷面喜剧" }
    });

    // 1) 直接回放原始失败样本：4 类病灶必须全部精准命中
    const failedLint = lintDirectorV7Script(COLUMBINA_REAL_FAILURE_SCREENPLAY, {
      libraryBundle: bundle,
      creatorContext: { fixedCharacter: "哥伦比娅" },
      planState: realPlanState
    });
    const codes = failedLint.issues.map((i) => i.code);
    assert.ok(codes.includes("DIRECTOR_V7_SCENE_COUNT_HIGH"), `expected SCENE_COUNT_HIGH, got ${codes}`);
    assert.ok(codes.includes("DIRECTOR_V7_BLUEPRINT_RULE_ANCHOR_MISSING"), `expected RULE_ANCHOR_MISSING, got ${codes}`);
    assert.ok(codes.includes("DIRECTOR_V7_SPATIAL_TELEPORT_CONTINUITY"), `expected SPATIAL_TELEPORT_CONTINUITY, got ${codes}`);
    assert.ok(codes.includes("DIRECTOR_V7_CORPUS_DIALOGUE_PLAGIARISM"), `expected CORPUS_DIALOGUE_PLAGIARISM, got ${codes}`);

    // 2) 验证合法反例：4 场闭环、说出木椅禁令、零瞬移、原创收尾台词 -> 100% 零误报通过
    const validLint = lintDirectorV7Script(VALID_COLUMBINA_REPAIRED_SCREENPLAY, {
      libraryBundle: bundle,
      creatorContext: { fixedCharacter: "哥伦比娅" },
      planState: realPlanState
    });
    assert.deepEqual(validLint.issues, []);

    // 3) 验证上游授权豁免：若作者显式在 lockedDialogue 指定某句原片台词，不误判为偷懒复读
    const lockedAuthCheck = lintDirectorV7Script(
      VALID_COLUMBINA_REPAIRED_SCREENPLAY.replace(
        "> 菲林斯：甜点时间结束，两位小馋猫该去刷牙了。",
        "> 菲林斯：好了小朋友们，今天的参观到此为止吧。"
      ),
      {
        libraryBundle: bundle,
        creatorContext: { fixedCharacter: "哥伦比娅" },
        planState: {
          ...realPlanState,
          lockedDialogue: ["好了小朋友们，今天的参观到此为止吧。"]
        }
      }
    );
    assert.deepEqual(lockedAuthCheck.issues, []);

    // 4) 从 WorkflowService.createDirectorPlanDraft 实际入口核验自动拦截诊断与次轮修复闭环
    const v7Client = new DirectorV7Client({
      baseUrl: mockServer.baseUrl,
      model: DIRECTOR_V7_HYBRID_MODEL,
      loraModel: "qwen4-director-v7-lora"
    });
    const workflow = new WorkflowService({
      clients: {
        Gemini: {
          generateJson: async () => ({}),
          async requestCompletion() {
            const parsed = parseDirectorV7Screenplay(VALID_COLUMBINA_REPAIRED_SCREENPLAY, { targetDurationSeconds: 60 });
            const columbinaAnchor = "哥伦比娅盯着蛋糕眨眨眼，头顶弹出极简气泡：木椅贴在屁股上画着等号。";
            const upgraded = VALID_COLUMBINA_REPAIRED_SCREENPLAY.replace(
              columbinaAnchor,
              "哥伦比娅黑瞳内三个纯白小高光点微微高频颤动，小嘴微张嘴角垂下一滴亮晶晶口水，耳边回响起刚才温柔叮嘱声身子猛地一僵急刹，随即头顶叮地亮起暖黄小电灯泡开心弯起笑眼，云朵气泡里浮现迷你自己稳坐木椅挪向蛋糕的画面。"
            );
            return {
              content: JSON.stringify({
                storySoul: {
                  coreIntent: "哥伦比娅馋草莓蛋糕馋到极致，却把不准离开木椅的禁令按字面死守到荒谬。",
                  signatureMoment: "被抓包时双手稳稳扶着木椅坐垫、咽下草莓一本正经证明自己没下椅子。"
                },
                creativeEdits: [
                  {
                    beatLabel: "第 1 场 · 渴望急刹到灵机一动",
                    beforeAnchor: columbinaAnchor,
                    diagnosis: "直接端出木椅贴屁股画等号的几何气泡，跳过了嘴馋生理反应与禁令急刹过程。",
                    upgradePlan: "补齐黑瞳三白点微颤口水馋相、叮嘱回响急刹、亮小电灯泡转喜与坐椅挪动直观气泡。",
                    expectedEffect: "观众能亲眼看到她从垂涎到克制再到想出歪招的连续趣味。"
                  }
                ],
                cuts: [],
                auditSummary: "提炼一本正经钻字面空子戏眼，升级第 1 场渴望到灵机一动的四拍微演出",
                title: "哥伦比娅：不许下椅子，那就带着椅子吧",
                storyText: upgraded,
                estimatedSeconds: parsed.estimatedSeconds,
                suggestedFixedCharacter: "",
                suggestedVertical: "",
                dialogueLines: parsed.dialogueLines,
                aiFilledDetails: ["补充三白点微颤波光馋相与亮灯泡灵机一动"],
                notes: [],
                auditItems: [
                  { dimension: "首尾闭环与连续性", status: "passed", finding: "通过", action: "无须修改" },
                  { dimension: "外貌、物理设定与 OOC 红线", status: "passed", finding: "通过", action: "无须修改" },
                  { dimension: "去硬塞老梗与强行道具", status: "passed", finding: "通过", action: "无须修改" },
                  { dimension: "黄金开场与收尾节奏", status: "passed", finding: "通过", action: "无须修改" },
                  { dimension: "精简台词与视听翻译", status: "revised", finding: "初稿第 1 场转念过于直给", action: "升级四拍渴望急刹亮灯泡微演出" }
                ]
              }),
              finishReason: "stop",
              usage: { promptTokens: 120, completionTokens: 190, totalTokens: 310 }
            };
          }
        },
        DirectorV7: v7Client
      },
      directorPlanLibrary: library,
      stageDefaults: {
        storyPlanner: { provider: DIRECTOR_V7_PROVIDER, model: DIRECTOR_V7_HYBRID_MODEL, maxCompletionTokens: 16384 },
        storyPlannerReview: { provider: "Gemini", model: "gemini-4-argon", thinkingLevel: "medium", maxCompletionTokens: 32768 }
      }
    });

    const draftResult = await workflow.createDirectorPlanDraft({
      series: "原神",
      enableFinalReview: true,
      creatorContext: { fixedCharacter: "哥伦比娅", vertical: "原神群像冷面喜剧", targetDurationSeconds: 60 },
      planState: realPlanState
    });

    assert.equal(stage2Calls, 2, "Should trigger 1 retry after catching the 4 failure modes");
    assert.match(retryPrompt, /DIRECTOR_V7_SCENE_COUNT_HIGH/u);
    assert.match(retryPrompt, /DIRECTOR_V7_BLUEPRINT_RULE_ANCHOR_MISSING/u);
    assert.match(retryPrompt, /DIRECTOR_V7_SPATIAL_TELEPORT_CONTINUITY/u);
    assert.match(retryPrompt, /DIRECTOR_V7_CORPUS_DIALOGUE_PLAGIARISM/u);
    assert.match(draftResult.draft.storyText, /绝对不准离开这张木椅哦/u);
    assert.match(draftResult.draft.storyText, /没下椅子/u);
    assert.doesNotMatch(draftResult.draft.storyText, /今天的参观到此为止吧/u);
  } finally {
    await mockServer.close();
    library.db?.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("replays 2026-12-15 Stage-1 topic repetition & full-body petrification failure sample (chair->rug loophole reskin + 全身变灰石化 + copied card quote) and verifies auto-retry into fresh topics", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "director-v7-topic-dedup-"));
  const dbPath = path.join(tmpDir, "library.sqlite");
  const library = new DirectorPlanLibrary(dbPath, randomBytes(32));
  library.addSeries("原神");
  for (const [subject, facet, detail] of [
    ["哥伦比娅", "性格与关系", "定位：天然黑吃货破防大师 / 字面逻辑执行者。专钻规则字面漏洞（不走门便翻窗、不许离椅便搬椅跑）。"],
    ["菈乌玛", "人设与OOC红线", "温和操心家长，叮嘱幼崽乖巧，面对狼藉现场无语破防。"],
    ["爱诺", "性格与关系", "手痒拆解发明家小魔丸。"],
    ["伊涅芙", "性格与关系", "理性机械看护，冷静科普控糖数据。"],
    ["桑多涅", "性格与关系", "傲娇人偶师，嘴硬爱面子。"],
    ["薇斯纳", "人设与OOC红线", "恶作剧司令，真相揭穿误伤女皇大人瞬间全身变灰石化。"],
    ["女皇大人", "人设与OOC红线", "极简压轴上司，仅靠轻咳与六字点名（「桑多涅，你出来一下」）控场。"],
    ["达妮卡", "性格与关系", "稳如泰山的三无女仆。"]
  ]) {
    await library.save({
      series: "原神",
      kind: "character",
      subject,
      facet,
      detail,
      alwaysInclude: false
    });
  }

  // 写入上一轮已出选题：椅子字面规则
  library.recordTopicHistory("原神", [
    {
      title: "哥伦比娅：不许下椅子，那就带着椅子吧",
      tagline: "三重错位叠加：一是家长『草莓蛋糕放干前绝对不准离开这张椅子』的字面防偷吃规矩，撞上小魔丸『把椅子绑在屁股上挪走就不算离开』的钻漏洞逻辑。",
      cast: ["哥伦比娅", "菈乌玛", "爱诺", "伊涅芙"]
    }
  ]);

  let geminiTopicCalls = 0;
  const capturedGeminiPrompts = [];
  const mockGemini = {
    config: { model: "gemini-4-argon", thinkingLevel: "medium", stages: {} },
    async generateJson(opts) {
      geminiTopicCalls += 1;
      capturedGeminiPrompts.push(opts.prompt);
      if (geminiTopicCalls === 1) {
        // 原样回放 2026-12-15 真实失败输出：T1 把“不准离开椅子”换皮成“双脚绝对不准离开这块圆地毯+绑鞋底带毯远征”，T2 照抄「桑多涅，你出来一下」并以「全身变灰石化」收尾
        return {
          blueprints: [
            {
              title: "哥伦比娅：地毯没越界，是我让它动的",
              mechanism: "三重错位叠加：一是哥伦比娅想够蜜饯撞上菈乌玛出门前「双脚绝对不准离开这块圆地毯」的字面铁律；二是爱诺机械爪把茶几推远；三是两人把圆地毯剪成两截绑在鞋底「带毯远征」撞见家长回家。",
              openingHook: "哥伦比娅盘腿坐在绒毛圆地毯正中央伸手够蜜饯差五厘米。",
              fourBeats: [
                "1. 起手／0-20秒：菈乌玛叮嘱「今天双脚绝对不准离开这块圆地毯」后离开。",
                "2. 升级／20-45秒：爱诺用机械抓手帮忙反把滑轮茶几推远三米。",
                "3. 破防／45-68秒：哥伦比娅双脚绑着两块裁开的圆地毯滑到茶几旁吃掉蜜饯。",
                "4. 收网／68-85秒：菈乌玛推门看见地毯大洞，哥伦比娅汇报脚没离开地毯。"
              ],
              endingFreeze: "菈乌玛保持微笑但双眼瞬间变成空白圆圈石化，苹果滚落脚边。"
            },
            {
              title: "桑多涅：发条没卡住，我只是懒得拧",
              mechanism: "桑多涅袖口蕾丝卷进八音盒发条拔不出手却嘴硬假装优雅撑桌，薇斯纳门外偷学，最后八音盒拖倒桑多涅撞见女皇大人。",
              openingHook: "桑多涅荷叶边袖口死死卡在黄铜八音盒旋转齿轮缝里。",
              fourBeats: [
                "1. 起手／0-20秒：桑多涅袖口被咬死却冲哥伦比娅嘴硬说喜欢这个撑桌姿势。",
                "2. 升级／20-45秒：薇斯纳在门外误以为是执行官威慑坐姿拉着达妮卡模仿。",
                "3. 破防／45-68秒：薇斯纳进屋请教吓得桑多涅手抖把发条拧到满格。",
                "4. 收网／68-85秒：女皇大人推门路过，轻咳一声平静开口「桑多涅，你出来一下」。"
              ],
              endingFreeze: "门边的薇斯纳全身变灰石化，哥伦比娅淡定咽下最后一口茶定格。"
            }
          ]
        };
      }
      // 第 2 轮根据诊断反馈返回两篇全新机制、零全身石化、零资料卡示例抄袭的合法反例选题
      return {
        blueprints: [
          {
            title: "哥伦比娅：标签写着苦药，我替你喝完了",
            mechanism: "爱诺怕草莓奶昔被控糖没收特意贴上『特浓苦凉茶』假标签藏进冰箱，哥伦比娅见伊涅芙嗓子冒烟贴心端去孝敬，反让爱诺眼睁睁看着奶昔被一口喝光还得鼓掌夸好喝。",
            openingHook: "爱诺鬼鬼祟祟往粉红保温壶上贴了一张手写大字条『极苦清火药，闲人勿碰』。",
            fourBeats: [
              "1. 起手／0-20秒：爱诺把伪装好的草莓奶昔塞进冰箱，转身向哥伦比娅炫耀绝对安全。",
              "2. 升级／20-45秒：伊涅芙播报数据太久散热风扇嗡嗡响，哥伦比娅乖巧打开冰箱捧出『清火药』递上。",
              "3. 破防／45-68秒：爱诺冲出来想拦却不敢承认里面是违禁甜饮，只能僵笑着编瞎话劝伊涅芙慢点喝。",
              "4. 收网／68-85秒：伊涅芙一口饮尽检测出超高糖分，微笑着把真苦瓜汁倒满保温壶递给爱诺补身体。"
            ],
            endingFreeze: "爱诺双手捧着冒绿气的保温壶嘴角狂抽，旁边的哥伦比娅认真竖起大拇指干脆定格。"
          },
          {
            title: "桑多涅：这封道歉信是帮别人审稿的",
            mechanism: "桑多涅熬夜写了三页给哥伦比娅赔罪的甜点清单却死不承认，谎称是在批改下属的检讨书，结果达妮卡按公文流程直接拿去复印分发到了下午茶桌上。",
            openingHook: "茶桌一角压着写满草莓塔与马卡龙赔偿条款的信纸，桑多涅一把用茶碟死死按住。",
            fourBeats: [
              "1. 起手／0-20秒：哥伦比娅好奇探头看信纸，桑多涅涨红脸谎称这是给笨蛋部下改的公文模板。",
              "2. 升级／20-45秒：路过的薇斯纳信以为真，虚心借走信纸说要拿去给达妮卡归档学习。",
              "3. 破防／45-68秒：桑多涅既不敢明抢承认是自己写的，又眼睁睁看着达妮卡端来一摞装订整齐的复印件。",
              "4. 收网／68-85秒：哥伦比娅翻开复印件第一行念出署名，平静把空盘推到桑多涅面前等兑现。"
            ],
            endingFreeze: "桑多涅捏着茶勺的手悬停在半空抖落一撮白糖，达妮卡默默替她翻到第二页清单定格。"
          }
        ]
      };
    }
  };

  try {
    const bundle = buildDirectorV7LibraryBundle({
      library,
      series: "原神",
      creatorContext: { fixedCharacter: "哥伦比娅" }
    });

    // 单元测试直接核验两条失败候选命中各自精确错误码
    const t1Issues = lintDirectorV7TopicCandidate(
      {
        title: "哥伦比娅：地毯没越界，是我让它动的",
        tagline: "撞上菈乌玛出门前「双脚绝对不准离开这块圆地毯」的字面铁律，把圆地毯剪成两截绑在鞋底「带毯远征」。",
        endingTwist: "双眼瞬间变成空白圆圈石化"
      },
      { recentTopics: bundle.recentTopics, libraryBundle: bundle, creatorContext: { fixedCharacter: "哥伦比娅" } }
    );
    assert.ok(t1Issues.some((i) => i.code === "DIRECTOR_V7_TOPIC_MECHANISM_CLONE"));

    const t2Issues = lintDirectorV7TopicCandidate(
      {
        title: "桑多涅：发条没卡住，我只是懒得拧",
        tagline: "袖口卷进八音盒发条",
        endingTwist: "女皇大人开口「桑多涅，你出来一下」，门边的薇斯纳全身变灰石化。"
      },
      { recentTopics: bundle.recentTopics, libraryBundle: bundle }
    );
    assert.ok(t2Issues.some((i) => i.code === "DIRECTOR_V7_TOPIC_PETRIFICATION_CLICHE"));
    assert.ok(t2Issues.some((i) => i.code === "DIRECTOR_V7_TOPIC_CARD_QUOTE_REPLAY"));

    // 从 WorkflowService.createDirectorPlanTopics 实际入口核验：首轮双双拦截并附带历史机制+反馈自动重想出新选题
    const workflow = new WorkflowService({
      clients: {
        Gemini: mockGemini,
        DirectorV7: new DirectorV7Client({ model: DIRECTOR_V7_HYBRID_MODEL })
      },
      directorPlanLibrary: library,
      stageDefaults: {
        storyPlanner: { provider: DIRECTOR_V7_PROVIDER, model: DIRECTOR_V7_HYBRID_MODEL, maxCompletionTokens: 16384 }
      }
    });

    const topicsRes = await workflow.createDirectorPlanTopics({
      series: "原神",
      count: 2,
      creatorContext: { fixedCharacter: "哥伦比娅", vertical: "原神群像轻喜剧" }
    });

    assert.equal(geminiTopicCalls, 2, "Should reject batch 1 clones/petrification and retry once");
    assert.match(capturedGeminiPrompts[0], /已用核心机制（严禁同构换皮）：三重错位叠加/u);
    assert.match(capturedGeminiPrompts[1], /DIRECTOR_V7_TOPIC_MECHANISM_CLONE/u);
    assert.match(capturedGeminiPrompts[1], /DIRECTOR_V7_TOPIC_PETRIFICATION_CLICHE/u);
    assert.equal(topicsRes.topics.length, 2);
    assert.equal(topicsRes.topics[0].title, "哥伦比娅：标签写着苦药，我替你喝完了");
    assert.doesNotMatch(JSON.stringify(topicsRes.topics), /全身变灰石化|圆地毯/u);
  } finally {
    library.db?.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("replays 2026-12-16 Stage-1 skeleton/rubric meta-tag leakage sample across topics->draft entry points and preserves valid in-universe counterexamples", async () => {
  // 1) 合法反例：剧内真实的「官方头衔」与合理剧情括号补充不得丢失一字
  const validCounterexample1 =
    "女皇大人连自己的官方头衔（长达四十个字的至冬礼法全称）都记不住，全靠达妮卡背诵。";
  const validCounterexample2 =
    "刃死鸭子嘴硬坚称巨猫芝麻酥体重没变（实为电子秤最高只显示 200 斤上限），银狼当场翻白眼拆台。";
  assert.equal(stripStage1PromptMetaTags(validCounterexample1), validCounterexample1);
  assert.equal(stripStage1PromptMetaTags(validCounterexample2), validCounterexample2);

  // 2) 原始失败样本回放（2026-12-16 task-1147.log 真实模型输出）+ WorkflowService 实际入口核验（createDirectorPlanTopics -> buildPlanStateFromTopic -> createDirectorPlanDraft）
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "director-v7-meta-tag-leak-"));
  const dbPath = path.join(tmpDir, "library.sqlite");
  const library = new DirectorPlanLibrary(dbPath, randomBytes(32));
  library.addSeries("原神");
  await library.save({
    series: "原神",
    kind: "character",
    subject: "茜特菈莉",
    facet: "性格与关系",
    detail: "定位：死鸭子嘴硬的长辈派傲娇。重度八重堂轻小说迷，偏爱能单手拿着吃腾手翻书的食物。"
  });
  await library.save({
    series: "原神",
    kind: "character",
    subject: "梦见月瑞希",
    facet: "性格与关系",
    detail: "定位：温柔冷补刀心理咨询师，端坐桌前慢悠悠品茶设套。"
  });

  let capturedStage1SystemPrompt = "";
  let capturedStage2UserPrompt = "";
  const mockGemini = {
    config: { model: "gemini-4-argon", thinkingLevel: "medium", stages: {} },
    async generateJson(opts) {
      capturedStage1SystemPrompt = opts.systemPrompt || "";
      return {
        blueprints: [
          {
            title: "茜特菈莉：只留了一只手，还能干嘛",
            mechanism:
              "【骨架B·幼稚较劲与高规格博弈型】两重错位叠加：一是心理咨询室里，茜特菈莉为藏住膝盖上摊开的八重堂恋爱新刊（原生小物件），单手死按桌沿装深沉，面对梦见月瑞希递来的双耳大茶碗展开单手端碗较劲；二是她嘴硬否认看书却顺嘴爆出新刊页码（官方日常细节）。",
            openingHook:
              "咨询室矮桌特写：茜特菈莉左手死死抠在桌布边缘遮挡膝盖，对面的梦见月瑞希微笑推过双耳宽口瓷碗（单一原生小物件）。",
            fourBeats: [
              "1. 起手／0-20秒：【骨架B·幼稚较劲博弈】梦见月瑞希提醒茶碗烫手需双手端稳，茜特菈莉硬撑单手五指劈叉扣碗沿。",
              "2. 升级／20-45秒：梦见月瑞希体贴往碗里续满热茶增重，茜特菈莉手腕抖出残影仍死不松开左手。",
              "3. 破防／45-68秒：梦见月瑞希随口聊起新刊剧情说错一处，茜特菈莉脱口抢答精确到第三章第十二页。",
              "4. 收网／68-85秒：茜特菈莉拍桌纠正的一瞬左手松开，膝头彩色插画轻小说啪嗒滑落到两人脚边。"
            ],
            endingFreeze: "梦见月瑞希弯腰拾起轻小说替她夹好书签推回桌面，茜特菈莉双手捂脸缩进椅背定格。"
          },
          {
            title: "梦见月瑞希：这碗甜汤，算作诊疗加餐",
            mechanism: validCounterexample1,
            openingHook: "梦见月瑞希端坐木桌前翻开厚厚一叠季度账本轻叹一口气。",
            fourBeats: [
              "1. 起手／0-20秒：茜特菈莉推门撞见瑞希对着季度报表揉太阳穴。",
              "2. 升级／20-45秒：茜特菈莉想反客为主给医生做心理疏导找回场子。",
              "3. 破防／45-68秒：瑞希顺势把未结清的加钟甜点账单推到茜特菈莉面前请她签字核对。",
              "4. 收网／68-85秒：茜特菈莉看着一长串甜食明细手抖按住钱包。"
            ],
            endingFreeze: "瑞希微笑递过羽毛笔，茜特菈莉捏着笔尖悬在账单上方定格。"
          }
        ]
      };
    }
  };

  const validCitlaliScreenplay = `**1　内　心理咨询室　日　（0–28 秒）**

咨询室矮木桌前，茜特菈莉左手死死按住垂落的桌布边缘，膝盖上藏着一本摊开的彩色插画小说。对面的梦见月瑞希微笑着将一只盛满热茶的双耳宽口瓷碗推到她面前。

> 梦见月瑞希：茶刚泡好，有点烫，请双手端稳哦。

茜特菈莉肩膀一僵，左手纹丝不动，右手硬着头皮五指劈叉扣住宽大的瓷碗沿悬空端起，手腕微微发颤。

> 茜特菈莉：不用！一只手就够了！

**2　内　心理咨询室　日　（28–56 秒）**

梦见月瑞希捧着自己的小茶杯慢悠悠抿了一口，目光温和地扫过茜特菈莉紧绷的左臂，提起桌上茶壶又往大瓷碗里添了小半碗热茶。

> 梦见月瑞希：说起来，八重堂那本新刊男主角好像在第五章告白失败了呢。

茜特菈莉端着沉重茶碗的右手抖出残影，闻言瞬间瞪大眼睛抢答。

> 茜特菈莉：胡说！明明是第三章第十二页就双向奔赴了！

**3　内　心理咨询室　日　（56–80 秒）**

话音刚落，咨询室陷入两秒安静。茜特菈莉激动的左手已经拍在了桌面上，膝头失去遮挡的恋爱轻小说啪嗒一声滑落在地毯中央，露出粉红色的封面。

> 梦见月瑞希：原来您连页码都背下来了呀。

> 茜特菈莉：我、我那是路过书摊不小心瞥见的！

梦见月瑞希弯腰优雅拾起轻小说，顺手拿过一张书签替她夹在第三章第十二页，轻轻推回桌角。茜特菈莉把大茶碗往桌上一顿，双手死死捂住通红的脸缩进椅背静止定格。`;

  const mockStage2Server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => {
      raw += c;
    });
    req.on("end", () => {
      const body = JSON.parse(raw);
      capturedStage2UserPrompt = body.messages?.find((m) => m.role === "user")?.content || "";
      res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: validCitlaliScreenplay }, finish_reason: null }] })}\n\n`);
      res.write(
        `data: ${JSON.stringify({
          choices: [{ delta: {}, finish_reason: "stop" }],
          usage: { prompt_tokens: 300, completion_tokens: 260, total_tokens: 560 }
        })}\n\n`
      );
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise((resolve) => mockStage2Server.listen(0, "127.0.0.1", resolve));
  const port = mockStage2Server.address().port;

  try {
    const workflow = new WorkflowService({
      clients: {
        Gemini: mockGemini,
        DirectorV7: new DirectorV7Client({
          baseUrl: `http://127.0.0.1:${port}/v1`,
          model: DIRECTOR_V7_HYBRID_MODEL
        })
      },
      directorPlanLibrary: library,
      stageDefaults: {
        storyPlanner: { provider: DIRECTOR_V7_PROVIDER, model: DIRECTOR_V7_HYBRID_MODEL, maxCompletionTokens: 16384 }
      }
    });

    const topicsRes = await workflow.createDirectorPlanTopics({
      series: "原神",
      count: 2,
      creatorContext: { fixedCharacter: "", vertical: "原神群像轻喜剧" }
    });

    assert.match(capturedStage1SystemPrompt, /严禁回显提示词标签或破次元元词汇/u);
    const t1 = topicsRes.topics[0];
    const t2 = topicsRes.topics[1];
    assert.doesNotMatch(t1.tagline, /骨架B|原生小物件|官方日常细节/u);
    assert.doesNotMatch(t1.openingHook, /骨架B|原生小物件/u);
    assert.match(t1.tagline, /^两重错位叠加：一是心理咨询室里，茜特菈莉为藏住膝盖上摊开的八重堂恋爱新刊，/u);
    assert.equal(t2.tagline, validCounterexample1, "Valid in-universe counterexample must remain untouched");

    const planStateFromCard = buildPlanStateFromTopic(t1);
    const draftRes = await workflow.createDirectorPlanDraft({
      series: "原神",
      enableFinalReview: false,
      creatorContext: { fixedCharacter: "", vertical: "原神群像轻喜剧" },
      planState: planStateFromCard
    });

    assert.doesNotMatch(capturedStage2UserPrompt, /【骨架B|原生小物件|（官方日常细节）/u);
    assert.match(capturedStage2UserPrompt, /【核心喜剧机制】两重错位叠加：一是心理咨询室里，茜特菈莉为藏住膝盖上摊开的八重堂恋爱新刊/u);
    assert.match(draftRes.draft.storyText, /第三章第十二页/u);
  } finally {
    await new Promise((resolve) => mockStage2Server.close(resolve));
    library.db?.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("replays 2026-12-16 11-character Genshin Stage-2 context overflow (7380+812=8192 truncation) by scoping Stage-2 to episode cast while preserving pinned memes and fallback counterexamples", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "director-v7-stage2-scope-"));
  const dbPath = path.join(tmpDir, "library.sqlite");
  const library = new DirectorPlanLibrary(dbPath, randomBytes(32));
  library.addSeries("原神");

  const elevenCharacters = [
    ["桑多涅", ["木偶"], "傲娇人偶师，极忌油腻汤汁沾湿纯白袖口。"],
    ["薇斯纳", ["司令大人"], "贪玩挑食总司令，爱偷把青菜夹进达妮卡盘里。"],
    ["达妮卡", [], "冷面三无女仆长，按规矩用公筷夹回青菜。"],
    ["女皇大人", ["冰之女皇", "安娜丝塔夏"], "极简压轴最高统帅，厌恶浪费食材。"],
    ["哥伦比娅", ["小鸽子", "少女"], "台词控制在 10 字以内短句，天然呆直球吃货。"],
    ["爱诺", [], "机械天才少女，重度甜食控。"],
    ["伊涅芙", [], "理性机械看护女仆，怕被拆螺丝。"],
    ["菈乌玛", ["拉乌玛"], "温柔操心咏月使，角冠沉重。"],
    ["菲林斯", [], "优雅执灯人绅士，极不擅长机械。"],
    ["茜特菈莉", [], "死鸭子嘴硬大萨满，重度八重堂轻小说迷。"],
    ["梦见月瑞希", ["瑞希"], "温柔冷补刀食梦貘心理诊疗师。"]
  ];
  for (const [subject, aliases, detail] of elevenCharacters) {
    await library.save({
      series: "原神",
      kind: "character",
      subject,
      facet: "人设与OOC红线",
      detail: `${detail}（补充长设定用于复现多阵营全量拼接时的上下文体积膨胀）`,
      aliases
    });
  }

  const meme1 = await library.save({
    series: "原神",
    kind: "meme",
    subject: "薇斯纳偷夹蔬菜，反手系达妮卡头发",
    detail: "薇斯纳悄悄把青菜拨进达妮卡盘里，下一秒青菜原路回到她勺上。",
    terms: ["薇斯纳", "达妮卡", "挑食"],
    meme: { origin: "薇斯纳官方语音", scene: "餐桌挑食拉锯战", status: "active" }
  });
  await library.save({
    series: "原神",
    kind: "meme",
    subject: "茜特菈莉单手翻轻小说，拒吃开胃酸食",
    detail: "茜特菈莉用厚卷宗挡着八重堂新刊单手抓烤肉。",
    terms: ["茜特菈莉", "轻小说"],
    meme: { origin: "茜特菈莉官方语音", scene: "偷看闲书被抓包", status: "active" }
  });

  // Stage-1 全量 bundle 必须完整保留 11 位角色与未置顶可选生活梗
  const fullBundle = buildDirectorV7LibraryBundle({ library, series: "原神" });
  assert.equal(fullBundle.characters.length, 11);
  assert.match(fullBundle.authorityBlock, /### 茜特菈莉/u);
  assert.match(fullBundle.authorityBlock, /### 伊涅芙/u);
  assert.match(fullBundle.authorityBlock, /【本系列可选生活梗/u);

  // 合法反例 1：当策划单尚未点名任何具体角色（匹配角色 < 2）时，无损回退保留全部 11 位角色
  const fallbackBlock = buildStage2ScopedAuthorityBlock(fullBundle, {
    activeBlueprint: "围绕一碗红油汤的餐桌推拉",
    draftInput: { planState: { premise: "餐桌攻防" } }
  });
  assert.match(fallbackBlock, /### 茜特菈莉/u);
  assert.match(fallbackBlock, /### 桑多涅/u);
  assert.doesNotMatch(fallbackBlock, /【本系列可选生活梗/u);

  // 原始失败样本回放：plan-a1a87cd75b3e4125《桑多涅：拿稳点，离我袖口远点！》经 WorkflowService.createDirectorPlanDraft 实际入口
  const capturedStage2Prompts = [];
  const validSoupScreenplay = `**1　内　冬宫小餐厅　夜　（0–26 秒）**

冬宫长木桌中央摆着一碗咕嘟冒红油泡的炖汤。桑多涅双手护着纯白蕾丝袖口往后缩了半尺，对面的薇斯纳鬼鬼祟祟夹起一片淌着红油的青菜叶伸向桌侧达妮卡的盘子。

> 桑多涅：拿稳点！溅到我袖口你就完了！

薇斯纳嘿嘿一笑，手腕故意往前一送，用筷子尖抵着碗沿把红油汤碗往桑多涅方向推过桌面中线。

> 薇斯纳：达妮卡小姐多吃点菜嘛！

**2　内　冬宫小餐厅　夜　（26–56 秒）**

站在桌侧的达妮卡神色如常，拿起公筷精准夹住那片青菜放回薇斯纳碗中，再按餐桌礼仪将汤碗往桌心轻轻一拨。光滑桌面上，汤碗顺着惯性直滑到桑多涅胸前。

> 达妮卡：司令大人，请用公筷。

桑多涅吓得端着椅子往后猛退抵住墙裙，一把扯起白餐巾当盾牌挡在胸口。薇斯纳趁达妮卡低头擦拭公筷，直接抄起大汤勺舀满红油青菜跨桌强塞。

> 桑多涅：烦死了！自己吃！

**3　内　冬宫小餐厅　夜　（56–80 秒）**

桑多涅隔着白餐巾用银叉死死抵住汤勺柄，两人一压一顶在汤碗上方僵持发抖。达妮卡波澜不惊上前一步，指尖礼貌抽走被压弯的汤勺柄换上干净公勺。

> 达妮卡：换公勺。

力道骤然落空，原汤勺在碗沿清脆一磕，青菜叶精准弹进薇斯纳张大嘴吸气的口中，一滴亮红汤油越过餐巾啪地溅上桑多涅鼻尖。薇斯纳鼓着腮帮嚼青菜僵住，桑多涅斗鸡眼死盯鼻尖红油珠手指发抖定格。`;

  const mockStage2Server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => {
      raw += c;
    });
    req.on("end", () => {
      const body = JSON.parse(raw);
      capturedStage2Prompts.push(body.messages?.find((m) => m.role === "user")?.content || "");
      res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: validSoupScreenplay }, finish_reason: null }] })}\n\n`);
      res.write(
        `data: ${JSON.stringify({
          choices: [{ delta: {}, finish_reason: "stop" }],
          usage: { prompt_tokens: 1800, completion_tokens: 620, total_tokens: 2420 }
        })}\n\n`
      );
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise((resolve) => mockStage2Server.listen(0, "127.0.0.1", resolve));
  const port = mockStage2Server.address().port;

  try {
    const workflow = new WorkflowService({
      clients: {
        Gemini: {
          config: { model: "gemini-4-argon", thinkingLevel: "medium", stages: {} },
          async generateJson() {
            throw new Error("Stage-1 should not be invoked when planState already has 4 beats");
          }
        },
        DirectorV7: new DirectorV7Client({
          baseUrl: `http://127.0.0.1:${port}/v1`,
          model: DIRECTOR_V7_HYBRID_MODEL
        })
      },
      directorPlanLibrary: library,
      stageDefaults: {
        storyPlanner: { provider: DIRECTOR_V7_PROVIDER, model: DIRECTOR_V7_HYBRID_MODEL, maxCompletionTokens: 16384 }
      }
    });

    const soupPlanState = {
      schemaVersion: "story_plan_state/1.0",
      workingTitle: "桑多涅：拿稳点，离我袖口远点！",
      narrativeMode: "dramatic",
      premise: "冬宫餐桌上围绕一碗滚烫的红油炖汤展开三人错位博弈：薇斯纳把青菜偷渡进达妮卡盘里，桑多涅生怕红油弄脏纯白袖口。",
      openingPremises: ["冬宫长桌上红油炖汤冒着亮红油泡，桑多涅护着纯白蕾丝袖口往后缩。"],
      confirmed: [{ id: "D1", topic: "出镜角色", statement: "桑多涅、薇斯纳、达妮卡" }],
      delegated: [],
      lockedDialogue: [],
      openTopics: [],
      beatPreview: [
        { order: 1, label: "起手", summary: "薇斯纳偷夹青菜，桑多涅银叉挡碗沿", status: "proposed", approxSeconds: 20 },
        { order: 2, label: "加码", summary: "达妮卡公筷夹回并摆正汤碗滑向桑多涅", status: "proposed", approxSeconds: 20 },
        { order: 3, label: "失控", summary: "薇斯纳抄大汤勺强塞，桑多涅用银叉死顶", status: "proposed", approxSeconds: 20 },
        { order: 4, label: "反转", summary: "达妮卡换公勺卸力，青菜弹进薇斯纳嘴里、红油溅上桑多涅鼻尖", status: "proposed", approxSeconds: 20 }
      ]
    };

    // Case A：未置顶梗时，Stage-2 只注入本集 3 位角色，剔除其余 8 位无关阵营角色与未置顶可选梗
    await workflow.createDirectorPlanDraft({
      series: "原神",
      enableFinalReview: false,
      creatorContext: { fixedCharacter: "桑多涅", vertical: "原神群像轻喜剧" },
      planState: soupPlanState
    });
    const promptUnpinned = capturedStage2Prompts[0];
    assert.match(promptUnpinned, /### 桑多涅/u);
    assert.match(promptUnpinned, /### 薇斯纳/u);
    assert.match(promptUnpinned, /### 达妮卡/u);
    assert.doesNotMatch(promptUnpinned, /### 茜特菈莉|### 梦见月瑞希|### 爱诺|### 伊涅芙|### 菈乌玛|### 菲林斯/u);
    assert.doesNotMatch(promptUnpinned, /【本系列可选生活梗/u);

    // 合法反例 2：作者显式置顶梗（pinnedMemeIds）时，Stage-2 必须保留【本集作者置顶必融系列梗】
    await workflow.createDirectorPlanDraft({
      series: "原神",
      libraryControl: { pinnedMemeIds: [meme1.item.id] },
      enableFinalReview: false,
      creatorContext: { fixedCharacter: "桑多涅", vertical: "原神群像轻喜剧" },
      planState: soupPlanState
    });
    const promptPinned = capturedStage2Prompts[1];
    assert.match(promptPinned, /【本集作者置顶必融系列梗】/u);
    assert.match(promptPinned, /薇斯纳偷夹蔬菜，反手系达妮卡头发/u);
  } finally {
    await new Promise((resolve) => mockStage2Server.close(resolve));
    library.db?.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("replays 2026-12-16 single-victim Silver Wolf / Sandrone streak samples and preserves locked-protagonist valid counterexamples", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "director-v7-victim-rotation-"));
  const library = seedStarRailLibrary(tmpDir);
  // 写入与 2026-12-16 真实 topic_history [255, 256] 一致的连续两集「银狼：...」历史记录
  library.recordTopicHistory("星铁", [
    {
      title: "银狼：一罐奶粉而已，至于让我掏钱吗？",
      tagline: "芝麻酥偷吃光奶粉罐，银狼与星找刃算账，拿空罐试探护短猫奴。",
      source: "draft"
    },
    {
      title: "银狼：点刀哥，这笔账你认不认？",
      tagline: "银狼把空奶粉罐摆在芝麻酥面前，诱使嘴硬护猫的刃当场破功买单。",
      source: "draft"
    }
  ]);

  let topicCallCount = 0;
  const capturedTopicPrompts = [];
  const capturedTurnCalls = [];

  const mockGemini = {
    async generateJson(opts) {
      if (opts.responseSchema?.name === "director_v7_stage1_turn") {
        capturedTurnCalls.push(opts);
        return {
          reply: "这组开场是芝麻酥闯祸，完全不必让银狼吃瘪！咱们直接让银狼用空奶粉罐设局精准拿捏刃的数码与护猫盲区，让冷面刀哥当场破功掏钱。",
          workingTitle: "刃：这罐子口太小，它钻不进去",
          narrativeMode: "dramatic",
          mechanism: "芝麻酥偷舔光奶粉，银狼设小局引诱护短的刃立下『猫脸根本塞不进罐口』的死Flag，结果肥猫闻味当场钻罐打脸亲爹。",
          openingHook: "银狼戴耳机打BOSS，星抱底朝天空奶粉罐跑来，脚边芝麻酥顶着一圈白奶粉胡子淡定舔爪。",
          newConfirmed: ["喜剧胜负手：银狼与星联手设局拿捏刃的护短死穴，刃冷汗破功买单"],
          delegated: [],
          lockedDialogue: [],
          fourBeats: [
            "起手困局：星抱空奶粉罐找银狼告状，揭出芝麻酥偷吃光整罐奶粉",
            "加码错位：刃回家冷脸护短，看着窄口铁罐坚称芝麻酥脸大钻不进去",
            "局面失控：银狼往空罐底弹了一指甲盖残粉，芝麻酥一头扎进罐口拔不出来",
            "反转定格：银狼举手机拍下猫顶铁罐特写，刃黑脸默默扫码下单两罐新奶粉"
          ],
          openTopics: [],
          questions: [],
          readinessStatus: "ready_for_draft",
          readinessSummary: "银狼设局反杀护短二舅的四拍闭环已就绪"
        };
      }

      topicCallCount += 1;
      capturedTopicPrompts.push(opts.prompt);
      if (topicCallCount === 1) {
        // 第 1 轮回放 2026-12-16 真实扎堆失败形态：未锁主角却继续连庄「银狼：...」，且同批次两条都押同一主角
        return {
          blueprints: [
            {
              title: "银狼：手柄按键粘住，绝对不是我干的",
              mechanism: "银狼偷喝果汁溅进手柄缝隙导致连招失灵，想甩锅给路过的星却越擦越粘。",
              openingHook: "游戏角色在屏幕里原地狂跳，银狼死命抠着粘糊糊的 A 键。",
              fourBeats: [
                "1. 起手／0-20秒：银狼趁没人把粘手的手柄塞到星怀里假装借她玩。",
                "2. 升级／20-45秒：星双手沾满草莓糖浆根本没碰按键，举着小手找流萤擦手。",
                "3. 破防／45-68秒：银狼桌角藏着的半盒橙汁被芝麻酥尾巴扫倒流满键盘垫。",
                "4. 收网／68-85秒：卡芙卡路过收走备用手柄，留下一包湿巾。"
              ],
              endingFreeze: "银狼捏着一张湿巾僵在粘住的键盘前，耳机里传来团灭音效干脆定格。"
            },
            {
              title: "刃：这台吹风机，风力还行",
              mechanism: "刃洗完猫找不到吹风机，把银狼刚拆封的旗舰显卡风扇接上电源当大号暖风机给芝麻酥吹毛。",
              openingHook: "餐桌上三风扇显卡嗡嗡满载旋转，刃冷着脸抱猫凑在散热鳍片前试风温。",
              fourBeats: [
                "1. 起手／0-20秒：刃嫌普通吹风机太吵惊猫，看中书房桌上带三个大风扇的金属方块。",
                "2. 升级／20-45秒：星蹲在旁边好奇问是不是新烤炉，刃淡定回答是静音烘干器。",
                "3. 破防／45-68秒：银狼拎着机箱螺丝刀兴冲冲跑出来找显卡，一眼看见猫毛糊满散热片。",
                "4. 收网／68-85秒：银狼举起显卡包装盒上的五位数价签怼到刃眼前，刃捏梳子的手微顿冒汗。"
              ],
              endingFreeze: "刃冷脸把自己的黑卡默默推过桌面，芝麻酥对着显卡风扇打了个喷嚏定格。"
            }
          ]
        };
      }
      // 第 2 轮根据防连庄反馈切换为「刃」+「星」双不同主角轮换
      return {
        blueprints: [
          {
            title: "刃：这台吹风机，风力还行",
            mechanism: "刃洗完猫找不到吹风机，把银狼刚拆封的旗舰显卡当成静音烘干器给芝麻酥吹毛，被价签当场处刑。",
            openingHook: "餐桌上三风扇显卡嗡嗡旋转，刃冷脸抱猫凑在散热鳍片前试风温。",
            fourBeats: [
              "1. 起手／0-20秒：刃嫌普通吹风机吵，看中桌上带三个大风扇的金属方块拿去吹猫。",
              "2. 升级／20-45秒：星蹲在旁边问是不是新风扇，刃淡定点头称风很柔和。",
              "3. 破防／45-68秒：银狼拎螺丝刀出来找显卡，看见猫毛飘进散热鳍片当场举起价签拆台。",
              "4. 收网／68-85秒：刃盯着五位数价签沉默两秒，默默掏出工资卡赔付。"
            ],
            endingFreeze: "刃捏着猫梳的手指微顿滑落一滴冷汗，银狼收走工资卡比了个耶干脆定格。"
          },
          {
            title: "星：空盒子是自己跑到床底下的！",
            mechanism: "星午睡前偷吃光流萤留的草莓蛋糕卷，把沾满奶油的空盒塞进床底，却被闻味钻床底卡住屁股的芝麻酥拖出来公开处刑。",
            openingHook: "星嘴角沾着一点白奶油躺在小床上闭眼装睡，小脚丫心虚地把纸盒往床底踢。",
            fourBeats: [
              "1. 起手／0-20秒：星把空蛋糕盒踢进床底深处，拉起小幽灵睡衣帽子假装熟睡。",
              "2. 升级／20-45秒：流萤推门进来找点心盒，轻声问阿星有没有看见草莓卷。",
              "3. 破防／45-68秒：床底突然传出沉闷喵呜，芝麻酥追着奶油味钻进去后圆肚皮卡在床沿。",
              "4. 收网／68-85秒：刃弯腰把猫抄出来，芝麻酥爪子上正死死勾着那只写着星名字贴纸的空盒。"
            ],
            endingFreeze: "星双手捂住嘴角白奶油从帽檐下露出圆溜溜大眼睛，流萤憋笑递来纸巾定格。"
          }
        ]
      };
    }
  };

  try {
    const bundle = buildDirectorV7LibraryBundle({ library, series: "星铁" });

    // 1) 回放同批次双「银狼/阿狼：...」或双「桑多涅：...」扎堆样本 + 连续两集连庄样本：未锁主角时精确命中两条轮换规则
    const streakIssues = lintDirectorV7TopicCandidate(
      {
        title: "银狼：手柄按键粘住，绝对不是我干的",
        tagline: "银狼偷喝果汁溅进手柄缝隙导致连招失灵",
        endingTwist: "银狼捏着湿巾僵在键盘前"
      },
      {
        recentTopics: bundle.recentTopics,
        collectedTopics: [{ title: "阿狼：这局网卡了不算数", tagline: "银狼打排位连败找借口" }],
        libraryBundle: bundle,
        creatorContext: { fixedCharacter: "" }
      }
    );
    assert.ok(streakIssues.some((i) => i.code === "DIRECTOR_V7_TOPIC_DUPLICATE_BATCH_LEAD"));
    assert.ok(streakIssues.some((i) => i.code === "DIRECTOR_V7_TOPIC_CONSECUTIVE_LEAD_STREAK"));

    // 2) 合法反例 A：作者显式锁定固定主角「银狼」时，绝不误杀同批次或连庄的「银狼：...」候选
    const lockedCounterexampleIssues = lintDirectorV7TopicCandidate(
      {
        title: "银狼：手柄按键粘住，绝对不是我干的",
        tagline: "银狼偷喝果汁溅进手柄缝隙导致连招失灵",
        endingTwist: "银狼捏着湿巾僵在键盘前"
      },
      {
        recentTopics: bundle.recentTopics,
        collectedTopics: [{ title: "银狼：这局网卡了不算数", tagline: "银狼打排位连败找借口" }],
        libraryBundle: bundle,
        creatorContext: { fixedCharacter: "银狼，星核猎手黑客少女" }
      }
    );
    assert.deepEqual(lockedCounterexampleIssues, [], "Explicitly locked fixedCharacter must never be blocked by rotation");

    // 3) 合法反例 B：未锁 fixedCharacter 但作者在本轮 direction 里明确点名「小姨/银狼」时，同样绝不误杀
    const directedCounterexampleIssues = lintDirectorV7TopicCandidate(
      {
        title: "银狼：手柄按键粘住，绝对不是我干的",
        tagline: "银狼偷喝果汁溅进手柄缝隙导致连招失灵",
        endingTwist: "银狼捏着湿巾僵在键盘前"
      },
      {
        recentTopics: bundle.recentTopics,
        collectedTopics: [{ title: "银狼：这局网卡了不算数", tagline: "银狼打排位连败找借口" }],
        libraryBundle: bundle,
        creatorContext: { fixedCharacter: "" },
        direction: "写两个阿狼打游戏翻车的日常"
      }
    );
    assert.deepEqual(directedCounterexampleIssues, [], "Explicit character mention in direction must bypass rotation lint");

    // 4) 从 WorkflowService.createDirectorPlanTopics 与 createDirectorPlanTurn 实际入口核验
    const workflow = new WorkflowService({
      clients: {
        Gemini: mockGemini,
        DirectorV7: new DirectorV7Client({ model: DIRECTOR_V7_HYBRID_MODEL })
      },
      directorPlanLibrary: library,
      stageDefaults: {
        storyPlanner: { provider: DIRECTOR_V7_PROVIDER, model: DIRECTOR_V7_HYBRID_MODEL, maxCompletionTokens: 16384 }
      }
    });

    const topicsRes = await workflow.createDirectorPlanTopics({
      series: "星铁",
      count: 2,
      creatorContext: { fixedCharacter: "", vertical: "星铁日常轻喜剧" }
    });
    assert.equal(topicCallCount, 2, "Should reject 3rd consecutive Silver Wolf lead on call 1 and rotate on call 2");
    assert.match(capturedTopicPrompts[0], /近期主角防连庄硬约束：最近已连续两集以「银狼」作为标题主视角/u);
    assert.match(capturedTopicPrompts[0], /候选故事引擎库/u);
    assert.doesNotMatch(capturedTopicPrompts[0], /示范 B · 高冷长辈现代常识盲区破功/u);
    assert.doesNotMatch(capturedTopicPrompts[0], /【跨班底爆款选题结构示范/u);
    assert.doesNotMatch(capturedTopicPrompts[0], /两重错位叠加：一是温馨对照组/u);
    assert.equal(topicsRes.topics.length, 2);
    assert.deepEqual(
      topicsRes.topics.map((t) => t.title.split("：")[0]),
      ["刃", "星"]
    );

    // 回放 plan-msg-63 开场共创入口：提示词不再硬塞「回旋镖机制 / 聪明反被聪明误」单向输家槽位，明确要求按闯祸方与角色盲区自然推演胜负
    const turnRes = await workflow.createDirectorPlanTurn({
      series: "星铁",
      creatorContext: { fixedCharacter: "", vertical: "星铁日常轻喜剧" },
      planState: {
        schemaVersion: "story_plan_state/1.0",
        workingTitle: "",
        narrativeMode: "",
        premise: "",
        openingPremises: [],
        confirmed: [],
        delegated: [],
        lockedDialogue: [],
        openTopics: [],
        beatPreview: []
      },
      history: [],
      userInput: {
        freeText:
          "银狼正在电脑桌前打游戏，星宝过来找银狼问：“小姨，二舅他们呢”银狼回：“他们出去啦？怎么了？”星回：“家里奶粉没啦”银狼：“你是猪吗？怎么跟芝麻酥一样能吃”星回：“才不是，都被芝麻酥吃完啦。”",
        answers: []
      }
    });
    assert.equal(capturedTurnCalls.length, 1);
    assert.match(capturedTurnCalls[0].systemPrompt, /严禁条件反射把吐槽役\/傲娇役定为单向吃瘪输家/u);
    assert.match(capturedTurnCalls[0].systemPrompt, /禁用细碎嘴屑\/面部粉渍当视觉铁证/u);
    assert.match(capturedTurnCalls[0].systemPrompt, /严禁把静止蹲坐的宠物或配角模糊挂在跑动角色的“脚边\/身旁”/u);
    assert.doesNotMatch(capturedTurnCalls[0].prompt, /回旋镖机制/u);
    assert.equal(turnRes.planTurn.planState.workingTitle, "刃：这罐子口太小，它钻不进去");
  } finally {
    library.db?.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("本地小模型按需拉起用完即关，健康检查不误唤醒，且局部精修直走纯 Gemini 零小模型调用", async () => {
  const { EventEmitter } = await import("node:events");
  const { createLocalV7Lifecycle } = await import("../src/local-v7-lifecycle.js");
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "director-v7-ondemand-"));
  const library = seedStarRailLibrary(tmpDir);

  let spawned = 0;
  let killed = 0;
  let fakeUp = false;
  const lifecycle = createLocalV7Lifecycle({
    env: { LOCAL_V7_PORT: "8081" },
    runtimeDir: tmpDir,
    allowInTest: true,
    pollIntervalMs: 5,
    readyTimeoutMs: 2000,
    resolveBinary: () => "/fake/llama-server",
    resolveModel: () => "/fake/qwen3-14b-v7-stage2-Q4_K_M.gguf",
    fetchImpl: async () => ({ ok: fakeUp }),
    spawnImpl: () => {
      spawned += 1;
      const child = new EventEmitter();
      child.pid = 42424;
      child.exitCode = null;
      child.killed = false;
      child.kill = () => {
        killed += 1;
        child.killed = true;
        child.exitCode = 0;
        fakeUp = false;
        queueMicrotask(() => child.emit("exit", 0, "SIGTERM"));
      };
      setTimeout(() => { fakeUp = true; }, 10);
      return child;
    }
  });

  try {
    // 1. checkHealth 在本地服务未启动时返回 onDemand=true 且不触发 spawn
    const v7Client = new DirectorV7Client({
      baseUrl: "http://127.0.0.1:8081/v1",
      model: DIRECTOR_V7_HYBRID_MODEL,
      loraModel: "qwen4-director-v7-lora",
      localLifecycle: lifecycle
    });
    const health = await v7Client.checkHealth();
    assert.equal(health.reachable, true);
    assert.equal(health.modelAvailable, true);
    assert.equal(health.onDemand, true);
    assert.equal(health.running, false);
    assert.equal(spawned, 0, "checkHealth 不得唤醒本地 llama-server");

    // 2. withLocalServer 按需拉起，执行完立即关闭释放内存
    const res = await lifecycle.withLocalServer("http://127.0.0.1:8081/v1", async () => {
      assert.equal(lifecycle.isManagedRunning(), true);
      return "ok";
    });
    assert.equal(res, "ok");
    assert.equal(spawned, 1);
    assert.equal(killed, 1);
    assert.equal(lifecycle.isManagedRunning(), false);

    // 3. 混合双脑模式下，带 revisionInstruction + existingDraft 的局部精修直走纯 Gemini，零本地小模型调用
    let v7DraftCalls = 0;
    v7Client.createDraft = async () => {
      v7DraftCalls += 1;
      throw new Error("局部精修不应唤醒本地小模型");
    };
    const revisedStory = `**1　内　星核猎手客厅　夜　（0–22 秒）**
客厅暖黄落地灯洒在浅原木地板上，左侧铺着蓝白格子桌布的电脑桌前，银狼戴着粉色耳机正狂敲键盘打游戏，屏幕里红光闪烁。
正后方浅灰沙发前的茶几右侧两步远，圆滚滚的黑猫芝麻酥如铅块般端坐在地毯边缘，目光一动不动盯着滚到墙角的空奶粉罐，尾巴尖慢悠悠拍打地板。
穿白色小幽灵连帽睡衣的星从右侧玄关快步跑进客厅中央，双手高高举着一只底朝天的空奶粉罐在银狼眼前晃了晃，鼓着腮帮满脸委屈。
> 星：小姨，二舅他们呢？家里奶粉全没啦。
> 银狼：他们出去买菜啦，你是猪吗，怎么跟芝麻酥一样能吃？

**2　内　星核猎手客厅　夜　（22–48 秒）**
星瞬间瞪大眼睛气呼呼地伸出短手指着茶几右侧的空罐子和芝麻酥，银狼按下游戏暂停键拉下耳机，顺着星指的方向眯眼看去，嘴角勾起促狭的坏笑，掏出手机快步绕到茶几前蹲下对准空罐子连拍两张证据。
芝麻酥面对闪光灯毫不慌张，慢悠悠抬起前爪把空奶粉罐轻轻往沙发底推了半寸，结果罐底撞到茶几腿发出一声清脆的金属回响，反而滴溜溜沿着地板一路滚向右侧玄关门口。
> 星：才不是我，全是芝麻酥喝的！
> 银狼：行啊芝麻酥，还学会当场销毁铁证了，这下看点刀哥回来怎么护着你。

**3　内　星核猎手玄关　夜　（48–75 秒）**
玄关门锁轻响，深胡桃木入户门被推开，刃系着围裙站在门框内侧，低头恰好看见那只滚到鞋尖前停住的空奶粉罐。
刃沉默两秒，弯腰单手面无表情地捡起空罐子，步履平稳地走回茶几旁把罐子端正摆在芝麻酥面前，顺手揉了揉黑猫的圆脑袋，抬头看向举着手机准备告状的银狼。
> 刃：它只是在帮忙检查库存，顺便提醒你该去超市补货了。
银狼举着手机僵在沙发边，星在一旁鼓着小脸盯着空罐子，整个客厅只剩下芝麻酥稳稳趴在地毯上发出的响亮呼噜声。`;

    let geminiReviewCalls = 0;
    const mockGemini = {
      async requestCompletion() {
        geminiReviewCalls += 1;
        const parsed = parseDirectorV7Screenplay(revisedStory, { targetDurationSeconds: 55 });
        return {
          content: JSON.stringify({
            storySoul: { coreIntent: "局部精修后保持三方博弈与清晰站位", signatureMoment: "刃面不改色把空罐摆回茶几" },
            creativeEdits: [],
            cuts: [],
            auditSummary: "纯 Gemini 局部精修完成。",
            title: "空罐铁证",
            storyText: revisedStory,
            estimatedSeconds: parsed.estimatedSeconds,
            suggestedFixedCharacter: "",
            suggestedVertical: "",
            dialogueLines: parsed.dialogueLines,
            aiFilledDetails: [],
            notes: [],
            auditItems: [
              { dimension: "首尾闭环与连续性", status: "passed", finding: "通过", action: "无须修改" },
              { dimension: "外貌、物理设定与 OOC 红线", status: "passed", finding: "通过", action: "无须修改" },
              { dimension: "去硬塞老梗与强行道具", status: "passed", finding: "通过", action: "无须修改" },
              { dimension: "黄金开场与收尾节奏", status: "passed", finding: "通过", action: "无须修改" },
              { dimension: "精简台词与视听翻译", status: "passed", finding: "通过", action: "无须修改" }
            ]
          }),
          finishReason: "stop",
          usage: { promptTokens: 80, completionTokens: 120, totalTokens: 200 }
        };
      }
    };
    const workflow = new WorkflowService({
      clients: { Gemini: mockGemini, DirectorV7: v7Client },
      directorPlanLibrary: library,
      stageDefaults: {
        storyPlanner: { provider: DIRECTOR_V7_PROVIDER, model: DIRECTOR_V7_HYBRID_MODEL, maxCompletionTokens: 16384 },
        storyPlannerReview: { provider: "Gemini", model: "gemini-4-argon", thinkingLevel: "medium", maxCompletionTokens: 32768 }
      }
    });
    const reviseRes = await workflow.createDirectorPlanDraft({
      series: "星铁",
      enableFinalReview: true,
      revisionInstruction: "把嘴边奶粉胡子改成滚到墙角的空奶粉罐",
      existingDraft: {
        title: "空罐铁证",
        storyText: "**1　内　客厅　夜　（0–20 秒）**\n芝麻酥嘴角沾着白奶粉胡子。"
      },
      creatorContext: { fixedCharacter: "银狼，星核猎手黑客少女", vertical: "群像喜剧", targetDurationSeconds: 55 },
      planState: {
        schemaVersion: "story_plan_state/1.0",
        workingTitle: "空罐铁证",
        narrativeMode: "dramatic",
        premise: "奶粉罐空了引发抓现行",
        openingPremises: [],
        confirmed: [],
        delegated: [],
        lockedDialogue: [],
        openTopics: [],
        beatPreview: []
      }
    });
    assert.equal(v7DraftCalls, 0, "局部精修绝不能调用本地小模型");
    assert.equal(geminiReviewCalls, 1, "局部精修应直接由云端 Gemini 执行");
    assert.equal(reviseRes.metadata.storyPlanner.provider, "Gemini");
    assert.match(reviseRes.draft.storyText, /空奶粉罐/u);
  } finally {
    library.db?.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("P1 回归：36 引擎贯通 V7 选题→记账→多轮共创，前提校验拦截「提到椅子但未立禁令」，终审区分作者硬锁与无代价软收尾", async () => {
  const { DirectorPlanLibrary } = await import("../src/director-plan-library.js");
  const { directorPlanDraftPolishPrompt } = await import("../src/director-plan-prompts.js");
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "v7-p1-regression-"));
  const library = new DirectorPlanLibrary(path.join(tmpDir, "library.sqlite"));
  try {
    library.save({
      series: "星铁",
      kind: "character",
      subject: "银狼",
      facet: "人设与OOC红线",
      detail: "毒舌游戏宅小姨，爱耍小聪明偷懒。"
    });
    library.save({
      series: "星铁",
      kind: "character",
      subject: "刃",
      facet: "人设与OOC红线",
      detail: "冷面护短猫奴，话少。"
    });
    library.save({
      series: "星铁",
      kind: "character",
      subject: "星",
      facet: "人设与OOC红线",
      detail: "Q版幼崽，叫刃二舅、银狼小姨。"
    });

    const bundle = buildDirectorV7LibraryBundle({
      library,
      series: "星铁",
      creatorContext: { fixedCharacter: "", vertical: "星铁日常轻喜剧" },
      topicCount: 2
    });
    assert.ok(bundle.storyEngines.length >= 4 && bundle.storyEngines.length <= 6, "Should sample 4-6 diverse engines from library.sqlite");
    assert.equal(bundle.counts.storyEngine, bundle.storyEngines.length);
    const capturedTopics = [];
    const capturedTurns = [];
    let pickedEnginesFromPrompt = [];
    const mockGemini = {
      async generateJson({ prompt, systemPrompt, responseSchema }) {
        if (responseSchema?.name === "director_v7_stage1_turn") {
          capturedTurns.push({ prompt, systemPrompt });
          return {
            reply: "按你的想法把拔河中段保留，让猫吃掉蛋糕后触发银狼翻倒。",
            workingTitle: "银狼：谁先松手谁输",
            narrativeMode: "dramatic",
            mechanism: "银狼拿旧规矩下套反被铅块猫爪拖进翻车局",
            openingHook: "餐桌正中半块蛋糕，银狼和星瞪眼举叉",
            newConfirmed: ["结局归属：最后让芝麻酥把蛋糕吃掉"],
            delegated: [],
            lockedDialogue: [],
            fourBeats: [
              "起手：银狼立下谁先松手谁输的规矩",
              "升级：银狼骗星看鞋伸手抢盘",
              "破防：铅块猫爪按住盘沿拔河撬不动",
              "收网：猫吞完松爪，银狼翻倒被星回扣旧规矩"
            ],
            openTopics: [],
            questions: [],
            readinessStatus: "ready_for_draft",
            readinessSummary: "可出稿"
          };
        }
        capturedTopics.push({ prompt, systemPrompt });
        const engineJsonMatch = prompt.match(/## 【候选故事引擎库[\s\S]*?\n(\[\{[\s\S]*?\}\])/u);
        assert.ok(engineJsonMatch, "Topic prompt must contain serialized candidate story engines JSON array");
        pickedEnginesFromPrompt = JSON.parse(engineJsonMatch[1]);
        assert.ok(pickedEnginesFromPrompt.length >= 4 && pickedEnginesFromPrompt.length <= 6);
        const firstEngine = pickedEnginesFromPrompt[0];
        const secondEngine = pickedEnginesFromPrompt[1];
        return {
          blueprints: [
            {
              engineId: firstEngine.id,
              engineName: firstEngine.engineName,
              title: "刃：这把伞我只借不送",
              mechanism: "刃死守借伞规矩却被星用字面逻辑带歪",
              openingHook: "玄关雨声里刃递出黑伞冷脸立规矩",
              fourBeats: [
                "1. 起手／0-20秒：刃叮嘱不许弄湿伞面，星乖巧点头",
                "2. 升级／20-45秒：星把伞倒过来装猫避雨",
                "3. 破防／45-68秒：银狼看戏拍视频却被猫甩一身水",
                "4. 收网／68-85秒：刃淡定撑走银狼的雨衣给猫盖上"
              ],
              endingFreeze: "银狼浑身湿透举着干爽黑伞呆滞，刃淡定关门"
            },
            {
              engineId: secondEngine.id,
              engineName: secondEngine.engineName,
              title: "星：小姨说这局能躺赢",
              mechanism: "银狼偷懒甩锅带娃反被幼崽直球断电反杀",
              openingHook: "客厅里银狼塞手柄给星自己躺平",
              fourBeats: [
                "1. 起手／0-20秒：银狼教星只按红色键帮挂机",
                "2. 升级／20-45秒：星顺手把排插红开关按灭",
                "3. 破防／45-68秒：屏幕全黑银狼跳脚",
                "4. 收网／68-85秒：星指着熄灭红灯认真邀功"
              ],
              endingFreeze: "银狼死盯黑屏，星高举排插邀功定格"
            }
          ]
        };
      }
    };

    const workflow = new WorkflowService({
      clients: {
        Gemini: mockGemini,
        DirectorV7: new DirectorV7Client({ model: DIRECTOR_V7_HYBRID_MODEL })
      },
      directorPlanLibrary: library,
      stageDefaults: {
        storyPlanner: { provider: DIRECTOR_V7_PROVIDER, model: DIRECTOR_V7_HYBRID_MODEL, maxCompletionTokens: 16384 }
      }
    });

    const topicsRes = await workflow.createDirectorPlanTopics({
      series: "星铁",
      count: 2,
      creatorContext: { fixedCharacter: "", vertical: "星铁日常轻喜剧" }
    });
    const chosenEngine = pickedEnginesFromPrompt[0];
    assert.equal(topicsRes.topics[0].engineId, chosenEngine.id);
    assert.equal(topicsRes.topics[0].engineName, chosenEngine.engineName);
    assert.match(capturedTopics[0].prompt, /候选故事引擎库/u);
    assert.doesNotMatch(capturedTopics[0].prompt, /【跨班底爆款选题结构示范/u);
    assert.doesNotMatch(capturedTopics[0].prompt, /两重错位叠加：一是温馨对照组/u);

    // 验证已写入 story_engine_usage（记录 1 次）
    const usageStats = library.storyEngineUsageStats("星铁");
    assert.equal(usageStats.get(chosenEngine.id)?.useCount, 1);

    // 验证选中卡片进入多轮共创后，engine 贯通到 createTurn，且新增决定标记为 source: "author"
    const stateFromCard = buildPlanStateFromTopic(topicsRes.topics[0], { lockConfirmed: false });
    assert.equal(stateFromCard.selectedEngine?.id, chosenEngine.id);
    assert.ok(stateFromCard.confirmed.every((d) => d.source === "ai_topic"));

    const turnRes = await workflow.createDirectorPlanTurn({
      series: "星铁",
      creatorContext: { fixedCharacter: "", vertical: "星铁日常轻喜剧" },
      planState: stateFromCard,
      history: [],
      userInput: { freeText: "最后让芝麻酥把蛋糕吃掉", answers: [] }
    });
    assert.match(capturedTurns[0].prompt, /当前延续的故事引擎/u);
    assert.ok(capturedTurns[0].prompt.includes(chosenEngine.engineName));
    const authorDecision = turnRes.planTurn.planState.confirmed.find((d) => d.topic === "结局归属");
    assert.equal(authorDecision?.source, "author");

    // 校验 Stage-3 终审提示词：区分硬锁/软实现、严禁无代价软收尾、含 18 秒台词支点红线
    const polishPrompt = directorPlanDraftPolishPrompt({
      creatorContext: { fixedCharacter: "银狼", vertical: "星铁日常轻喜剧" },
      planState: turnRes.planTurn.planState,
      initialDraft: {
        title: "测试",
        storyText: "**1　内　餐厅　日　（0–20 秒）**\n银狼和星抢蛋糕。\n> 银狼：给我！",
        estimatedSeconds: 75,
        dialogueLines: [{ speaker: "银狼", line: "给我！" }]
      }
    });
    assert.match(polishPrompt, /策划决定权限分层/u);
    assert.match(polishPrompt, /作者共创硬锁/u);
    assert.match(polishPrompt, /AI 自动填充软实现/u);
    assert.match(polishPrompt, /老实掏钱买单 \+ 开心比耶道谢/u);
    assert.match(polishPrompt, /连续 18 秒以上/u);

    // 校验 Codex 椅子反例：第 1 场仅泛提「椅子在那边」而未下达禁令必须被 lint 拦截，真立禁令必须放行
    const chairPlanState = {
      ...stateFromCard,
      premise: "菈乌玛叮嘱『奶油定型前绝对不准离开这张椅子』，哥伦比娅背着椅子蹭去偷吃蛋糕"
    };
    const bypassScript = [
      "**1　内　客厅　夜　（0–20 秒）**",
      "客厅餐桌旁放着木椅和草莓蛋糕，哥伦比娅坐在木椅上，菈乌玛站在桌边叮嘱。",
      "> 菈乌玛：椅子在那边。草莓蛋糕要等奶油定型之后才能动哦。",
      "> 哥伦比娅：嗯。",
      "菈乌玛转身离开客厅，哥伦比娅低头盯着草莓蛋糕露出期待眼神。",
      "**2　内　客厅　夜　（20–50 秒）**",
      "哥伦比娅起身把木椅顶在屁股后面一步步蹭向餐桌，稳稳把椅子放回桌边，伸手抓起大草莓大口咬下。",
      "> 哥伦比娅：好吃。",
      "**3　内　客厅　夜　（50–75 秒）**",
      "菈乌玛推门回到客厅看见空盘子和坐在木椅上的哥伦比娅，双眼瞬间变成空白圆圈眼。",
      "> 菈乌玛：蛋糕呢？",
      "> 哥伦比娅：没离开椅子。"
    ].join("\n\n").padEnd(500, "　");

    const bypassLint = lintDirectorV7Script(bypassScript, {
      libraryBundle: bundle,
      creatorContext: { fixedCharacter: "哥伦比娅" },
      planState: chairPlanState
    });
    assert.ok(
      bypassLint.issues.some((i) => i.code === "DIRECTOR_V7_BLUEPRINT_RULE_ANCHOR_MISSING"),
      `Mentioning '椅子在那边' without a prohibition rule must still fail lint: ${JSON.stringify(bypassLint.issues)}`
    );

    const validChairScript = bypassScript.replace(
      "> 菈乌玛：椅子在那边。草莓蛋糕要等奶油定型之后才能动哦。",
      "> 菈乌玛：奶油定型前绝对不准离开这张椅子哦。"
    );
    const validChairLint = lintDirectorV7Script(validChairScript, {
      libraryBundle: bundle,
      creatorContext: { fixedCharacter: "哥伦比娅" },
      planState: chairPlanState
    });
    assert.equal(
      validChairLint.issues.some((i) => i.code === "DIRECTOR_V7_BLUEPRINT_RULE_ANCHOR_MISSING"),
      false,
      `Explicit prohibition on chair in scene 1 must pass rule anchor check: ${JSON.stringify(validChairLint.issues)}`
    );
  } finally {
    library.db?.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("Stage-1/2 死锁回归：回放 plan-531c56ec140d4229 原始失败样本（上游超长幼崽引述台词 + 转身回厨房/冲到走廊/隔门画外音）与三轮失败透明诊断", async () => {
  const { serializeServerError } = await import("../src/server-error.js");
  const { createApiRequestError } = await import("../public/compiler-observability.js");
  const { createDirectorPlanController } = await import("../public/director-plan-controller.js");

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "v7-stage2-deadlock-"));
  const library = seedStarRailLibrary(tmpDir);
  let stage2Mode = "repair_from_dequoted";
  const stage2Prompts = [];

  // 原始失败选题样本（2026-12-18 plan-531c56ec140d4229：第 4 拍给星塞入 32 字单句台词）
  const overlongStarTopic = {
    id: "T2",
    title: "刃：说了它在热身，用不着你管",
    tagline: "刃在厨房烤小鱼干，芝麻酥猛拍空喂食器，银狼端走鱼盘搁去走廊矮柜看戏，反被肥猫踩碎新拆封限定掌机",
    openingHook: "厨房料理台边，芝麻酥啪啪猛拍空喂食器，刃面无表情擦着烤盘，对倚在门框喝汽水的银狼冷冷开口：「没饿，它在热身。」",
    coreConflict: "升级与假转机／20-45秒：银狼眼珠一转端起那盘小鱼干：「行，我端去走廊柜子上放着，它敢追出去扑食你就帮我刷一周碗！」银狼顺手把鱼盘搁在门外走廊的矮柜高处，转身回厨房抱臂看戏；芝麻酥立刻迈着实心圆步慢悠悠踱出厨房，刃抱臂闭目养神：「赌就赌，它只看风景。」",
    escalationSecond: "不可逆破防／45-68秒：走廊突然传来「咔嚓」一声闷响，银狼得意挑眉正要开口讨债，穿小幽灵睡衣的星抱着空牛奶盒慢吞吞走进厨房，仰起小脸好奇发问：「小姨，能踩出彩色雪花的扁盒子，贵不贵呀？」银狼随口接话：「什么扁盒子，家里哪有那玩意？」",
    endingTwist: "代价回扣／68-85秒：星指了指走廊矮柜方向，认真补充第二句：「就是你刚拆开快递、印着小狐狸的那个新游戏机呀，芝麻酥踩在上面吃鱼干呢！」银狼手里的汽水罐当场捏瘪喷出一股白沫，冲到走廊一看——矮柜上空鱼盘被舔得反光，芝麻酥正稳稳蹲在碎成蛛网花屏的限定掌机上打呼噜。 → 走廊矮柜旁，银狼捧着屏幕碎裂闪雪花的限定掌机僵在原地，厨房门内传来刃冷淡低沉的一句回扣：「嗯，没扑空，算你赢。」伴随芝麻酥响亮的呼噜声。",
    cast: ["银狼", "星", "芝麻酥", "刃"],
    estimatedSeconds: 80,
    narrativeMode: "dramatic"
  };

  // 合法反例选题：银狼拉开刃的衣柜门说 15 字长句，主语是银狼而非刃，绝不误报刃超 14 字红线
  const validWardrobeTopic = {
    id: "T1",
    title: "银狼：解气的事，小姨从不白帮忙",
    tagline: "银狼收了流萤蛋糕跑腿费，顺水推舟忽悠星拿旧贴纸贴满刃的黑风衣清库存",
    openingHook: "阳台栏杆边，星举着卷边贴纸册抗议，刃抱起芝麻酥冷淡开口：「风吹的。」",
    coreConflict: "衣帽间里，银狼拉开刃挂满一整排黑风衣的衣柜门，煞有介事指点：「他最讨厌花里胡哨，贴满他就破防了。」还在星宝面前转了个圈：「快贴满，某些人明天没衣服穿喽！」",
    escalationSecond: "门外流萤端着茶盘探头验收旧贴纸清理进度，银狼咬了一口草莓蛋糕卷晃了晃空册皮：「清干净了，一张没留。」",
    endingTwist: "刃抱猫推门进来取风衣，芝麻酥伸爪拍了一下发光贴纸喵了一声，刃摸猫头低声说：「喜欢？留着吧。」直接披着贴纸风衣淡定离开。",
    cast: ["银狼", "星", "芝麻酥", "刃"],
    estimatedSeconds: 80,
    narrativeMode: "dramatic"
  };

  // 原始失败剧本样本：Stage-2 照搬 32 字单句台词触发 DIRECTOR_V7_SPEECH_LENGTH_OOC
  const rawFailedScreenplay = [
    "**1　内　厨房　日　（0–20 秒）**",
    "厨房料理台边，芝麻酥抬起圆黑爪子啪啪猛拍空喂食器，刃面无表情擦着烤盘，对倚在门框喝汽水的银狼冷冷开口。",
    "> 刃：没饿，它在热身。",
    "银狼嗤笑一声，指着被拍出凹痕的不锈钢喂食器拆台。",
    "> 银狼：点刀哥，盆都拍瘪了还嘴硬？",
    "> 芝麻酥：喵～",
    "刃把刚烤好的小鱼干装进瓷盘，冷脸死撑。",
    "> 刃：猫有分寸，从不乱扑。",
    "**2　内　走廊　日　（20–45 秒）**",
    "银狼眼珠一转端起那盘小鱼干走到走廊矮柜旁。",
    "> 银狼：行，我端去走廊柜子上放着，它敢追出去扑食你就帮我刷一周碗！",
    "银狼顺手把鱼盘搁在门外走廊的矮柜高处，转身回厨房抱臂看戏；芝麻酥立刻迈着实心圆步慢悠悠踱出厨房，刃在厨房料理台边抱臂闭目养神。",
    "> 刃：赌就赌，它只看风景。",
    "**3　内　厨房　日　（45–68 秒）**",
    "走廊突然传来咔嚓一声闷响，银狼得意挑眉正要开口讨债，穿小幽灵睡衣的星抱着空牛奶盒慢吞吞走进厨房，仰起小脸好奇发问。",
    "> 星：小姨，踩出雪花的扁盒子贵吗？",
    "> 银狼：什么扁盒子，家里哪有那玩意？",
    "**4　内　走廊　日　（68–85 秒）**",
    "星指了指走廊矮柜方向，认真补充第二句。",
    "> 星：就是你刚拆开快递、印着小狐狸的那个新游戏机呀，芝麻酥踩在上面吃鱼干呢！",
    "银狼手里的汽水罐当场捏瘪喷出一股白沫，冲到走廊一看——矮柜上空鱼盘被舔得反光，芝麻酥正稳稳蹲在碎成蛛网花屏的限定掌机上打呼噜。走廊矮柜旁，银狼捧着屏幕碎裂闪雪花的限定掌机僵在原地，厨房门内传来刃冷淡低沉的一句回扣，伴随芝麻酥响亮的呼噜声。",
    "> 刃：嗯，没扑空，算你赢。"
  ].join("\n\n");

  // 合法反例剧本：星拆为两句幼崽短句，且「转身回厨房 + 冲到走廊 + 厨房门内传来刃」动线合法零误报
  const validSplitScreenplay = rawFailedScreenplay.replace(
    "> 星：就是你刚拆开快递、印着小狐狸的那个新游戏机呀，芝麻酥踩在上面吃鱼干呢！",
    "> 星：就印小狐狸的新游戏机呀！\n\n星伸出小短手指了指门外矮柜。\n\n> 星：芝麻酥正踩在上面吃鱼呢！"
  );

  const mockServer = await startMockDualBrainServer(async (body) => {
    const userPrompt = body.messages.find((m) => m.role === "user")?.content || "";
    stage2Prompts.push(userPrompt);
    if (stage2Mode === "always_fail") {
      return { content: rawFailedScreenplay };
    }
    return { content: validSplitScreenplay };
  });

  try {
    const bundle = buildDirectorV7LibraryBundle({
      library,
      series: "星铁",
      creatorContext: { fixedCharacter: "", vertical: "星铁日常轻喜剧" }
    });

    // 1) 上游 Stage-1 选题核验：精准拦截星 32 字长句，且不误杀银狼在「刃的衣柜 / 星宝面前」说的长句
    const badTopicIssues = lintDirectorV7TopicCandidate(overlongStarTopic, { libraryBundle: bundle });
    assert.ok(
      badTopicIssues.some((i) => i.code === "DIRECTOR_V7_TOPIC_SPEECH_LENGTH_OOC" && i.reason.includes("星")),
      `Expected topic speech length OOC for 星, got ${JSON.stringify(badTopicIssues)}`
    );
    const goodTopicIssues = lintDirectorV7TopicCandidate(validWardrobeTopic, { libraryBundle: bundle });
    assert.deepEqual(goodTopicIssues, []);

    // 2) Stage-2 分场剧本核验：原始 32 字台词被拦，拆短后配合「转身回厨房/冲到走廊/厨房门内传来刃」合法过检（不误报瞬移）
    const savedFailedPlanState = buildPlanStateFromTopic(overlongStarTopic, { lockConfirmed: true });
    const rawFailedLint = lintDirectorV7Script(rawFailedScreenplay, {
      libraryBundle: bundle,
      planState: savedFailedPlanState
    });
    assert.deepEqual(rawFailedLint.issues.map((i) => i.code), ["DIRECTOR_V7_SPEECH_LENGTH_OOC"]);

    const validSplitLint = lintDirectorV7Script(validSplitScreenplay, {
      libraryBundle: bundle,
      planState: savedFailedPlanState
    });
    assert.deepEqual(validSplitLint.issues, []);

    // 3) 实际入口 WorkflowService.createDirectorPlanDraft：
    //    (a) 已存策划单中的非锁定超长台词在喂给 Stage-2 前自动转为去引号「台词大意 + 拆短句要求」；
    const v7Client = new DirectorV7Client({
      baseUrl: mockServer.baseUrl,
      model: DIRECTOR_V7_HYBRID_MODEL,
      loraModel: "qwen4-director-v7-lora"
    });
    const workflow = new WorkflowService({
      clients: {
        Gemini: { generateJson: async () => ({}) },
        DirectorV7: v7Client
      },
      directorPlanLibrary: library,
      stageDefaults: {
        storyPlanner: { provider: DIRECTOR_V7_PROVIDER, model: DIRECTOR_V7_HYBRID_MODEL, maxCompletionTokens: 16384 }
      }
    });

    const okDraft = await workflow.createDirectorPlanDraft({
      series: "星铁",
      enableFinalReview: false,
      creatorContext: { fixedCharacter: "", vertical: "星铁日常轻喜剧", targetDurationSeconds: 80 },
      planState: savedFailedPlanState
    });
    assert.equal(stage2Prompts.length, 1);
    assert.doesNotMatch(stage2Prompts[0], /就是你刚拆开快递、印着小狐狸的那个新游戏机呀/u);
    assert.match(stage2Prompts[0], /「就是你刚拆开快递。」停顿半秒，分句接着说：「印着小狐狸的那个新游戏机呀。」又补上一句：「芝麻酥踩在上面吃鱼干呢！」/u);
    assert.match(okDraft.draft.storyText, /就印小狐狸的新游戏机呀/u);

    //    (b) 当 Stage-2 连续三次违规时，ModelPipelineError.diagnostics 完整保留 3 次尝试诊断，且服务端序列化与前端 failDraft 直接透出具体违规原因
    stage2Mode = "always_fail";
    const err = await workflow.createDirectorPlanDraft({
      series: "星铁",
      enableFinalReview: false,
      creatorContext: { fixedCharacter: "", vertical: "星铁日常轻喜剧", targetDurationSeconds: 80 },
      planState: savedFailedPlanState
    }).then(() => null, (e) => e);

    assert.ok(err instanceof ModelPipelineError);
    assert.equal(err.code, "STAGE_CONTRACT_EXHAUSTED");
    assert.match(err.message, /角色「星」违反短句人设红线/u);
    assert.deepEqual(
      err.diagnostics.map((d) => [d.metadata?.attempt, d.code]),
      [
        [1, "DIRECTOR_V7_SPEECH_LENGTH_OOC"],
        [2, "DIRECTOR_V7_SPEECH_LENGTH_OOC"],
        [3, "DIRECTOR_V7_SPEECH_LENGTH_OOC"]
      ]
    );

    const serialized = serializeServerError(err);
    assert.equal(serialized.status, 502);
    assert.equal(serialized.body.details.length, 3);
    const apiErr = createApiRequestError(serialized.body, serialized.status);
    const controller = createDirectorPlanController();
    const errMsgEntry = controller.failDraft(apiErr);
    assert.match(errMsgEntry.text, /角色「星」违反短句人设红线（上限 18 个有效字，当前 32 字）/u);
  } finally {
    await mockServer.close();
    library.db?.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("V4 魔丸本体灵魂接入回归：跨班底引擎净选防本班底旧片自喂换皮、单引擎池无损回退、以及张三李四替换必死与去伪科幻硬护栏", async () => {
  const {
    buildV7StoryEnginesSection,
    engineTouchesCast,
    prioritizeCrossCastStoryEngines
  } = await import("../src/director-plan-story-engines.js");
  const { PURE_COMEDY_STANDARD } = await import("../src/director-plan-comedy-engines.js");
  const { DIRECTOR_PLAN_DRAFT_POLISH_SYSTEM_PROMPT } = await import("../src/director-plan-prompts.js");

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "director-v7-mowan-v4-"));
  const library = seedStarRailLibrary(tmpDir);
  try {
    // 1) 内置 36 引擎池下，星铁系列抽出的候选引擎必须 100% 优先选用不与已建卡角色及别名重合的跨班底干净引擎
    const bundle = buildDirectorV7LibraryBundle({
      library,
      series: "星铁",
      creatorContext: { fixedCharacter: "", vertical: "星铁日常轻喜剧" },
      topicCount: 2
    });
    const hsrCastNames = [...bundle.aliasToCanonical.keys()];
    assert.ok(bundle.storyEngines.length >= 4);
    for (const eng of bundle.storyEngines) {
      assert.equal(
        engineTouchesCast(eng, { characterNames: hsrCastNames }),
        false,
        `Engine ${eng.id} (${eng.engineName}) touches HSR cast and should yield to cross-cast clean engines`
      );
    }

    // 2) 合法反例：当引擎池仅剩 1 张与当前班底有词面重合的用户自定义引擎时，必须无损保留不丢空
    const singleOverlap = [
      {
        id: "eng-custom-hsr",
        engineName: "自定义猎手引擎",
        category: "测试",
        coreHumanMisalignment: "测试错位",
        infoGapPattern: "测试信息差",
        antiCopyGuard: {
          bannedDomains: ["银狼打游戏", "抢客厅遥控器"],
          bannedEventMechanics: ["砸碎掌机", "倒计时机关"],
          bannedSurfaceWords: ["银狼", "点刀哥"]
        }
      }
    ];
    const fallbackPrioritized = prioritizeCrossCastStoryEngines(singleOverlap, { characterNames: hsrCastNames });
    assert.equal(fallbackPrioritized.length, 1);
    const enginesSection = buildV7StoryEnginesSection(fallbackPrioritized, {
      count: 2,
      characterNames: hsrCastNames
    });
    assert.match(enginesSection, /张三李四替换必死测试/u);
    assert.match(enginesSection, /avoidEventMechanics/u);
    assert.doesNotMatch(enginesSection, /银狼打游戏/u, "Character-tainted bannedDomain must be sanitized out");
    assert.match(enginesSection, /抢客厅遥控器/u, "Clean bannedDomain must be preserved");
    assert.match(enginesSection, /倒计时机关/u, "Clean bannedEventMechanic must be preserved");

    // 3) 校验 Hybrid Stage-1 / 纯 Gemini / 终审提示词均同步落实 V4 魔丸本体铁律
    const captured = [];
    const mockGemini = {
      async generateJson(opts) {
        captured.push(opts);
        return {
          blueprints: [
            {
              title: "刃：这针扎偏了，重来",
              mechanism: "星拿玩具医疗箱给刃看病下重手，刃触发丰饶不死自愈绿光满血坐起反把银狼拉下水陪诊",
              openingHook: "星举着塑料听诊器蹲在沙发边，刃面无表情伸出胳膊",
              fourBeats: [
                "1. 起手／0-20秒：银狼哄星去给二舅体检换自己清静打日常",
                "2. 升级／20-45秒：星搬来巨型拔罐器与玩具锤一通直球猛操作，刃倒地冒出丰饶自愈小绿花满血坐起",
                "3. 破防／45-68秒：刃面不改色夸手艺好，单手把看戏的银狼按上诊疗垫",
                "4. 收网／68-85秒：星高举十个玩具听诊吸盘往银狼背上贴"
              ],
              endingFreeze: "银狼趴在沙发垫上生无可恋，刃端茶冷脸点评一句她肩周炎重定格"
            },
            {
              title: "星：垃圾桶里真的有金色传说",
              mechanism: "星翻新买的大号分类垃圾桶翻出银狼私藏的限量点心券，卡芙卡微笑截胡请全屋吃下午茶",
              openingHook: "星整个人倒栽进客厅崭新的银色脚踏桶里，小脚丫在桶外晃悠",
              fourBeats: [
                "1. 起手／0-20秒：银狼刚把甜品免单券贴在全新空桶内壁自诩灯下黑最安全",
                "2. 升级／20-45秒：星路过触发开拓者翻桶本能，一头扎进空桶摸出烫金信封",
                "3. 破防／45-68秒：星高举信封冲卡芙卡炫耀翻出金色传说，银狼飞扑堵嘴晚了半拍",
                "4. 收网／68-85秒：卡芙卡微笑接过免单券夸阿狼孝顺请全屋喝茶"
              ],
              endingFreeze: "星捧着大号草莓杯开心晃脚丫，银狼对着空桶桶盖呆滞定格"
            }
          ]
        };
      }
    };
    const workflow = new WorkflowService({
      clients: {
        Gemini: mockGemini,
        DirectorV7: new DirectorV7Client({ model: DIRECTOR_V7_HYBRID_MODEL })
      },
      directorPlanLibrary: library,
      stageDefaults: {
        storyPlanner: { provider: DIRECTOR_V7_PROVIDER, model: DIRECTOR_V7_HYBRID_MODEL, maxCompletionTokens: 16384 }
      }
    });
    await workflow.createDirectorPlanTopics({
      series: "星铁",
      count: 2,
      creatorContext: { fixedCharacter: "", vertical: "星铁日常轻喜剧" }
    });
    assert.equal(captured.length, 1);
    assert.match(captured[0].systemPrompt, /张三李四替换必死测试/u);
    assert.match(captured[0].systemPrompt, /全息代码改物理重力/u);
    assert.match(captured[0].systemPrompt, /压碎\/摔烂游戏机/u);
    assert.doesNotMatch(captured[0].systemPrompt, /丰饶不死自愈复活|发条齿轮人偶/u, "Global prompt must not bias specific series gags");
    assert.match(captured[0].prompt, /3 秒秒懂 \+ 张三李四替换必死测试/u);
    assert.match(PURE_COMEDY_STANDARD, /张三李四替换必死测试/u);
    assert.match(DIRECTOR_PLAN_DRAFT_POLISH_SYSTEM_PROMPT, /全息代码改物理重力/u);
    assert.match(DIRECTOR_PLAN_DRAFT_POLISH_SYSTEM_PROMPT, /实现一户一壶/u);

    // 4) 校验 Stage-2 作用域裁剪剥离仅限 Stage-1 发散用的「多元喜剧切口轮换库」，且唯一可推导的已登记角色裸台词行不漏检
    await library.save({
      series: "星铁",
      kind: "character",
      subject: "刃",
      facet: "多元喜剧切口轮换库",
      detail: "①古风杀手职业病；②猫奴双标；③丰饶体质低频测试锚点",
      overwrite: true
    });
    const refreshedBundle = buildDirectorV7LibraryBundle({ library, series: "星铁" });
    assert.match(refreshedBundle.authorityBlock, /丰饶体质低频测试锚点/u, "Stage-1 full bundle must include rotation menu");
    const stage2Scoped = buildStage2ScopedAuthorityBlock(refreshedBundle, {
      activeBlueprint: "刃与银狼在客厅斗嘴",
      workingTitle: "刃：测试"
    });
    assert.doesNotMatch(stage2Scoped, /丰饶体质低频测试锚点/u, "Stage-2 scoped block must stay compact within 6144 SFT window");

    const bareDlgParsed = parseDirectorV7Screenplay(
      "**1　内　客厅　日　（0–20 秒）**\n\n刃抱猫坐着。\n\n刃：没胖。\n＞ 阿狼：「胡说八道！」\n特写：电子秤屏幕闪烁。",
      { aliasToCanonical: refreshedBundle.aliasToCanonical, targetDurationSeconds: 20 }
    );
    assert.deepEqual(bareDlgParsed.dialogueLines, [
      { speaker: "刃", line: "没胖。" },
      { speaker: "银狼", line: "「胡说八道！」" }
    ]);
    assert.match(bareDlgParsed.storyText, /特写：电子秤屏幕闪烁。/u, "Non-character colons must remain action lines");

    // 5) 回放真实线上 #281 -> #282「丰饶自愈连发 + 砍一刀叠塞丰饶试毒」失败样本，并校验作者显式点名豁免与全新切口合法反例
    const { buildRecentMotifCooldownPrompt } = await import("../src/director-v7-client.js");
    const realHistory281 = [
      {
        title: "银狼：这金光凭什么是灰色的？",
        tagline:
          "银狼抽卡连歪急需蹭欧气改命，把刃头顶被重物砸出丰饶自愈绿光的画面误判成神级出货特效，联手星偷袭刃想蹭一发十连，而钻废纸箱寻宝的星却被金光追着喂嘴里。"
      }
    ];
    const cooldownPrompt = buildRecentMotifCooldownPrompt({ recentTopics: realHistory281, direction: "" });
    assert.match(cooldownPrompt, /丰饶不死\/自愈复活冒绿光绿花/u);
    assert.match(cooldownPrompt, /抽卡歪小保底\/氪648玄学/u);
    assert.match(cooldownPrompt, /翻垃圾桶\/钻废纸箱寻宝/u);

    const replay282Issues = lintDirectorV7TopicCandidate(
      {
        title: "刃：把号交出来，我替你砍",
        tagline:
          "银狼赖床喊刃去书房平板帮忙砍一刀清体力，仙舟古风剑客脑回路的刃误当成江湖除魔暗语，带星与芝麻酥对平板展开物理除魔与丰饶自愈试毒。"
      },
      {
        recentTopics: realHistory281,
        libraryBundle: refreshedBundle,
        creatorContext: { fixedCharacter: "" }
      }
    );
    const replay282Codes = replay282Issues.map((i) => i.code);
    assert.ok(replay282Codes.includes("DIRECTOR_V7_TOPIC_MOTIF_COOLDOWN"), `Expected motif cooldown hit, got ${replay282Codes}`);
    assert.ok(
      replay282Codes.includes("DIRECTOR_V7_TOPIC_DOUBLE_GIMMICK_STUFFING"),
      `Expected double gimmick stuffing hit, got ${replay282Codes}`
    );

    // 合法反例 A：作者在 direction 明确点名要写「丰饶自愈复活」时，尊重作者主权不触发冷却拦截
    const explicitAuthorIssues = lintDirectorV7TopicCandidate(
      {
        title: "刃：这点小伤，死不了",
        tagline: "刃被星的玩具锤砸出丰饶自愈绿光淡定坐起"
      },
      {
        recentTopics: realHistory281,
        libraryBundle: refreshedBundle,
        creatorContext: { fixedCharacter: "刃" },
        direction: "专门写一集刃触发丰饶自愈绿光的搞笑日常"
      }
    );
    assert.deepEqual(explicitAuthorIssues, []);

    // 合法反例 B：切换到刃的「杀手职业病毁尸灭迹 / 男妈妈粗线条家务」全新切口时，100% 零误报通过
    const freshBladeAngleIssues = lintDirectorV7TopicCandidate(
      {
        title: "刃：这滩红印，处理干净了",
        tagline: "星偷喝树莓汁洒满白地毯怕被妈妈发现，求助二舅刃帮忙擦地，结果杀手职业病发作的刃直接按毁尸灭迹标准把整块地毯卷走藏进阳台柜"
      },
      {
        recentTopics: realHistory281,
        libraryBundle: refreshedBundle,
        creatorContext: { fixedCharacter: "" }
      }
    );
    assert.deepEqual(freshBladeAngleIssues, []);
  } finally {
    library.db?.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("回放 plan-397a5a9344f74883 四大降质病灶：卸除内置引擎多槽缝合、拦截死物说话人与伪逻辑搭桥、本机 8081 混合模式 Stage-2 直走云端 Gemini 4 冷面直出", async () => {
  const { buildV7StoryEnginesSection } = await import("../src/director-plan-story-engines.js");
  const { DIRECTOR_PLAN_DRAFT_POLISH_SYSTEM_PROMPT } = await import("../src/director-plan-prompts.js");
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "director-v7-golden4-alignment-"));
  const library = seedStarRailLibrary(tmpDir);
  try {
    const bundle = buildDirectorV7LibraryBundle({ library, series: "星铁" });

    // 1) 内置 seed 引擎剥离 roleDynamics / infoGapPattern 多槽位束缚并优先推荐 engineId 留空；用户自定义引擎（isSeed=false）保留完整槽位
    const seedSection = buildV7StoryEnginesSection(
      [
        {
          id: "seed-engine-14",
          isSeed: true,
          engineName: "外行跨界代管翻车",
          category: "跨界错位",
          coreHumanMisalignment: "外行按字面脑回路接管内行事务",
          roleSlotTraits: { A: "自信代班者", B: "专业物主", C: "失控载体" },
          infoGapPattern: "A自信接管->瞎操作->越补救越荒唐",
          rhythmBudget: { idealScenes: "3-4场" }
        }
      ],
      { count: 2, characterNames: bundle.characterNames }
    );
    assert.match(seedSection, /自由直球构思优先（默认推荐跳过引擎，engineId 与 engineName 直接填 ""）/u);
    assert.doesNotMatch(seedSection, /"roleDynamics"/u, "Seed engines must not inject 3-role slot templates");
    assert.doesNotMatch(seedSection, /"infoGapPattern"/u, "Seed engines must not inject multi-beat sitcom plot formulas");

    const customSection = buildV7StoryEnginesSection(
      [
        {
          id: "custom-engine-01",
          isSeed: false,
          engineName: "用户自建双人互坑",
          category: "自定义",
          coreHumanMisalignment: "两人互相甩锅",
          roleSlotTraits: { A: "甩锅者", B: "接盘反杀者" },
          infoGapPattern: "甩锅反被将计就计"
        }
      ],
      { count: 1, characterNames: bundle.characterNames }
    );
    assert.match(customSection, /"roleDynamics"/u, "User-created non-seed engines keep custom roleDynamics");
    assert.match(customSection, /"infoGapPattern"/u, "User-created non-seed engines keep custom infoGapPattern");

    // 2) 回放 plan-397a5a9344f74883 选题伪逻辑搭桥与设备弹窗说话人拦截
    const frankensteinTopicIssues = lintDirectorV7TopicCandidate(
      {
        title: "刃：把号交出来，我替你砍",
        tagline: "刃拔下没插电的充电线贴在手腕上试图吸出平板妖毒，平板提示：助力成功！"
      },
      {
        recentTopics: [],
        libraryBundle: bundle,
        creatorContext: { fixedCharacter: "" }
      }
    );
    const topicCodes = frankensteinTopicIssues.map((i) => i.code);
    assert.ok(topicCodes.includes("DIRECTOR_V7_TOPIC_INANIMATE_SPEAKER"), `Expected inanimate speaker ban, got ${topicCodes}`);
    assert.ok(
      topicCodes.includes("DIRECTOR_V7_TOPIC_PSEUDO_LOGIC_STITCHING"),
      `Expected pseudo-logic stitching ban, got ${topicCodes}`
    );

    const blandChoreTopicIssues = lintDirectorV7TopicCandidate(
      {
        title: "流萤：阿星，虫子真的跑了吗",
        tagline: "星偷吃蜂蜜小蛋糕骗流萤有虫子",
        endingTwist: "卡芙卡微笑着把刷碗海绵递到星面前罚去把盘子刷干净"
      },
      {
        recentTopics: [],
        libraryBundle: bundle,
        creatorContext: { fixedCharacter: "" }
      }
    );
    assert.ok(
      blandChoreTopicIssues.some((i) => i.code === "DIRECTOR_V7_TOPIC_BLAND_CHORE_ENDING"),
      `Expected bland chore punishment ending ban, got ${blandChoreTopicIssues.map((i) => i.code)}`
    );

    // 3) 回放 plan-397a5a9344f74883 剧本正文 `> 平板提示：助力成功！` 死物说话人 + 未建卡路人 + 终审偷加嘴角蛋糕屑拦截，以及四篇金标风格合法反例放行
    const cleanGoldenScreenplay = `**1　内　星核猎手客厅　日　（0–24 秒）**
客厅茶几上摆着一盘烤得漆黑冒绿烟的暗黑曲奇。银狼捏着鼻子退到沙发后，伸手把刚路过的刃按在茶几前。
星趴在沙发靠背上探出半个脑袋，眨眼盯着那盘黑炭曲奇。
> 银狼：刀哥，星亲手烤的孝心饼干，你先尝第一口。
> 星：小姨烤焦的！不是我！

**2　内　星核猎手客厅　日　（24–54 秒）**
刃低头看了一眼黑炭曲奇，面无表情拿起最大的一块塞进嘴里咔嚓咬碎。
下一秒刃直挺挺向后仰倒在地毯上，头顶啪地爆出三朵清脆的翠绿光花，双手交叠在胸前安详闭眼。银狼吓得手里的掌机滑进沙发缝，弯腰伸指头去探刃的鼻息。
> 银狼：喂，刀哥，一块焦饼干不至于吧？
> 星：二舅冒绿花啦！

**3　内　星核猎手客厅　日　（54–80 秒）**
三秒刚过，刃头顶绿光一收，上半身像弹簧板一样直挺挺90度坐起，面不改色把整盘黑炭曲奇直接端起来塞进银狼怀里，转头按住星的肩膀。
> 刃：太好吃了。剩下的全留给你们小姨，一口都别跟她抢。
> 星：好，盯紧小姨全部吃完！
银狼捧着整盘冒绿烟的黑炭曲奇僵在原地，星搬来小板凳坐在她正对面双手托腮死死盯住，干脆切黑。`;

    const brokenPopupScreenplay = cleanGoldenScreenplay.replace(
      "> 星：二舅冒绿花啦！",
      "星嘴角沾着一粒金黄蛋糕屑。\n> 平板提示：助力成功！\n> 路人甲：快看那边！"
    );
    const popupLint = lintDirectorV7Script(brokenPopupScreenplay, {
      libraryBundle: bundle,
      creatorContext: { fixedCharacter: "" }
    });
    const popupCodes = popupLint.issues.map((i) => i.code);
    assert.ok(popupCodes.includes("DIRECTOR_V7_INANIMATE_SPEAKER_OOC"), `Expected inanimate speaker OOC, got ${popupCodes}`);
    assert.ok(popupCodes.includes("DIRECTOR_V7_UNREGISTERED_SPEAKER_OOC"), `Expected unregistered speaker OOC, got ${popupCodes}`);
    assert.ok(popupCodes.includes("DIRECTOR_V7_MOUTH_CRUMB_STAIN_OOC"), `Expected mouth crumb stain OOC, got ${popupCodes}`);

    const cleanLint = lintDirectorV7Script(cleanGoldenScreenplay, {
      libraryBundle: bundle,
      creatorContext: { fixedCharacter: "" }
    });
    assert.deepEqual(cleanLint.issues, [], "Clean Golden-4 style deadpan screenplay must pass with 0 lint issues");

    // 4) 本机 127.0.0.1:8081 混合模式下，Stage-2 直走云端 Gemini 4 text/plain 冷面直出（零本地 llama-server 拉起），且自动拦截重试死物说话人
    let localSpawnCount = 0;
    const stage2GeminiCalls = [];
    const mockGemini = {
      config: {
        model: "gemini-4-neon",
        thinkingLevel: "low",
        stages: {
          storyPlanner: { model: "gemini-4-argon", thinkingLevel: "low" },
          storyPlannerReview: { model: "gemini-4-argon", thinkingLevel: "low" }
        }
      },
      async requestCompletion(opts) {
        stage2GeminiCalls.push(opts);
        return {
          content: stage2GeminiCalls.length === 1 ? brokenPopupScreenplay : cleanGoldenScreenplay,
          finishReason: "stop",
          usage: { promptTokens: 300, completionTokens: 420, totalTokens: 720 }
        };
      },
      async generateJson() {
        throw new Error("Stage-2 direct screenplay should prefer plain-text requestCompletion");
      }
    };

    const localLoopbackV7 = new DirectorV7Client({
      baseUrl: "http://127.0.0.1:8081/v1",
      model: DIRECTOR_V7_HYBRID_MODEL,
      loraModel: "qwen4-director-v7-lora",
      localLifecycle: {
        canAutoManage: () => true,
        withLocalServer: async () => {
          localSpawnCount += 1;
          throw new Error("Must NOT boot local 4-bit 14B llama-server when Cloud Gemini 4 Stage-2 is active");
        }
      }
    });

    const workflow = new WorkflowService({
      clients: { Gemini: mockGemini, DirectorV7: localLoopbackV7 },
      directorPlanLibrary: library,
      stageDefaults: {
        storyPlanner: { provider: DIRECTOR_V7_PROVIDER, model: DIRECTOR_V7_HYBRID_MODEL, maxCompletionTokens: 16384 }
      }
    });

    const draftRes = await workflow.createDirectorPlanDraft({
      series: "星铁",
      enableFinalReview: false,
      creatorContext: { fixedCharacter: "", vertical: "星铁日常轻喜剧", targetDurationSeconds: 80 },
      planState: {
        schemaVersion: "story_plan_state/1.0",
        workingTitle: "刃：剩下的全留给小姨",
        narrativeMode: "dramatic",
        premise: "银狼推不死之身的刃试吃烤焦曲奇，反被刃复活后睁眼说瞎话逼她吃完一整盘。",
        openingPremises: ["茶几上摆着一盘烤焦曲奇"],
        confirmed: [],
        delegated: [],
        lockedDialogue: [],
        openTopics: [],
        beatPreview: [
          { order: 1, label: "起手", summary: "银狼哄刃先尝第一口焦曲奇", status: "confirmed", approxSeconds: 20 },
          { order: 2, label: "试毒", summary: "刃咬碎当场躺平冒出三朵复活绿花", status: "confirmed", approxSeconds: 25 },
          { order: 3, label: "坐起", summary: "刃三秒满血坐起端起整盘曲奇", status: "confirmed", approxSeconds: 15 },
          { order: 4, label: "反杀", summary: "刃夸太好吃全留给小姨并让星盯紧她吃完", status: "confirmed", approxSeconds: 20 }
        ]
      }
    });

    assert.equal(localSpawnCount, 0, "Zero local quantized 14B calls");
    assert.equal(stage2GeminiCalls.length, 2, "Attempt 1 rejected on > 平板提示, Attempt 2 passed cleanly");
    assert.equal(stage2GeminiCalls[0].responseMimeType, "text/plain");
    assert.match(stage2GeminiCalls[0].systemPrompt, /极简冷面分镜白描/u);
    assert.match(stage2GeminiCalls[1].prompt, /DIRECTOR_V7_INANIMATE_SPEAKER_OOC/u);
    assert.equal(draftRes.metadata.storyPlanner.stage2Provider, "Gemini");
    assert.doesNotMatch(draftRes.draft.storyText, /平板提示/u);
    assert.match(draftRes.draft.storyText, /剩下的全留给你们小姨/u);
    assert.match(DIRECTOR_PLAN_DRAFT_POLISH_SYSTEM_PROMPT, /优先让 creativeEdits 与 cuts 直接输出空数组 \[\] 原样放行/u);
    assert.match(DIRECTOR_PLAN_DRAFT_POLISH_SYSTEM_PROMPT, /「宁砍勿圆」去凑数挂件/u);
    assert.match(DIRECTOR_PLAN_DRAFT_POLISH_SYSTEM_PROMPT, /尾刀单点死磕、严禁双话题拼句/u);
    assert.match(stage2GeminiCalls[0].systemPrompt, /0 秒直入结果态/u);
    assert.match(stage2GeminiCalls[0].systemPrompt, /零凑数小挂件/u);
    assert.match(stage2GeminiCalls[0].systemPrompt, /中段脱线暴击（反顺拐）/u);
    assert.match(stage2GeminiCalls[0].systemPrompt, /尾刀单点死磕（严禁双话题拼句）/u);

    const { buildStyleBibleDirectingGuide } = await import("../src/director-plan-style-bibles.js");
    const { storyboardPromptWithLockedDialogue } = await import("../src/storyboard-prompts.js");
    const comedyGuides = buildStyleBibleDirectingGuide({
      presetId: "comedy-contrast-45ep",
      title: "45 集高反差轻喜剧圣经（盲评 9.1 分）"
    });
    assert.ok(comedyGuides.storyboardGuide.length <= 1400, `storyboardGuide slimmed (${comedyGuides.storyboardGuide.length})`);
    assert.ok(comedyGuides.shotPromptGuide.length <= 950, `shotPromptGuide slimmed (${comedyGuides.shotPromptGuide.length})`);
    assert.match(comedyGuides.storyboardGuide, /原剧本最高权威·横版舞台直拍铁律/u);
    assert.match(comedyGuides.storyboardGuide, /近景与特写占全片 35%–45%/u);
    assert.match(comedyGuides.storyboardGuide, /禁真人浅景深虚化过肩前景挡脸/u);
    assert.match(comedyGuides.storyboardGuide, /1–5 人同场横向一字或围桌正面敞开/u);
    assert.match(comedyGuides.storyboardGuide, /优先从设备背面拍角色脸部反应/u);
    assert.match(comedyGuides.storyboardGuide, /占画框高度 75%–85% 的正面贴脸大头颜艺/u);
    assert.match(comedyGuides.storyboardGuide, /背后灵抓包/u);
    assert.match(comedyGuides.storyboardGuide, /省帧跳切/u);
    assert.match(comedyGuides.storyboardGuide, /禁拆起中落或切无头双腿升天框/u);
    assert.match(comedyGuides.storyboardGuide, /双手手掌全程死死向下压平紧贴盖面/u);
    assert.match(comedyGuides.storyboardGuide, /脸庞与下巴沿水平方向依次向左转再向右转快速摇头三次/u);
    assert.match(comedyGuides.shotPromptGuide, /严禁用肉眼看不清的『瞳孔骤缩』代替卡通变形眼/u);
    assert.match(comedyGuides.shotPromptGuide, /手机平板从背面拍脸防屏幕乱码/u);
    assert.match(comedyGuides.shotPromptGuide, /严禁写左右摇晃或残影/u);

    const comedyDesignPrompt = storyboardPromptWithLockedDialogue({
      durationWindow: { min: 65, max: 90 },
      targetDurationSeconds: 78,
      targetAspectRatio: "16:9",
      styleBible: { presetId: "comedy-contrast-45ep", title: "45 集高反差轻喜剧圣经（盲评 9.1 分）" }
    });
    assert.doesNotMatch(comedyDesignPrompt, /大动作拆成起、中、落三个镜头：例如蹬地起跳只拍脚/u);
    assert.doesNotMatch(comedyDesignPrompt, /切到地板特写，一只脚蹬地起跳出画/u);
    assert.doesNotMatch(comedyDesignPrompt, /先局部，后脸；先声音，后画面/u);
    assert.match(comedyDesignPrompt, /防双道具分身铁律/u);
    assert.match(comedyDesignPrompt, /占满画框高度的 55%–70%/u);
    assert.match(comedyDesignPrompt, /对口型与颜艺\/转头错峰/u);
  } finally {
    library.db?.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("createTurn、createDraft 散句补蓝图与终审标题核验均贯通 8 集特征梗冷却锁、红线拦截及悬空标题防线", async () => {
  const {
    directorPlanDraftPrompt,
    directorPlanDraftPolishPrompt
  } = await import("../src/director-plan-prompts.js");
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "director-v7-turn-draft-cooldown-"));
  const library = seedStarRailLibrary(tmpDir);
  try {
    library.recordTopicHistory(
      "星铁",
      [
        {
          title: "刃：说了别按，我没死透",
          tagline: "刃咬一口焦黑苦瓜酥触发丰饶不死被动直挺挺倒地冒出小绿花坐起"
        }
      ],
      { source: "draft" }
    );
    const bundle = buildDirectorV7LibraryBundle({ library, series: "星铁" });

    // 1) createTurn：首轮误用近期冷却中的「丰饶复活冒绿花」被 DIRECTOR_V7_TOPIC_MOTIF_COOLDOWN 驳回，第二轮自动换切口通过
    const turnCalls = [];
    const mockGeminiForTurn = {
      async generateJson(opts) {
        turnCalls.push(opts);
        if (turnCalls.length === 1) {
          return {
            reply: "就写刃试吃黑暗料理触发复活！",
            workingTitle: "银狼：刀哥你胸口怎么又开花",
            narrativeMode: "dramatic",
            mechanism: "银狼哄刃试吃过期辣条，刃触发丰饶不死被动胸口冒小绿花复活坐起反手塞回银狼嘴里。",
            openingHook: "银狼把红油辣条递到刃嘴边。",
            newConfirmed: ["死局：刃吃下辣条触发丰饶复活绿花"],
            delegated: [],
            lockedDialogue: [],
            fourBeats: [
              "银狼骗刃辣条是养生草药。",
              "刃嚼完直挺挺躺倒胸口冒出丰饶小绿花满血坐起。",
              "星以为二舅变魔术拍手叫好。",
              "刃面无表情把整包辣条塞回银狼手里盯着她吃完。"
            ],
            openTopics: [],
            questions: [],
            readinessStatus: "ready_for_draft",
            readinessSummary: "四拍齐备"
          };
        }
        return {
          reply: "换刃的古风数码盲区切口，单核直球更好笑！",
          workingTitle: "银狼：点刀哥，你这水冷挺硬核",
          narrativeMode: "dramatic",
          mechanism: "银狼偷懒让不懂电脑硬件的刃给新水冷机箱加水，刃当成给芝麻酥配的恒温饮水机灌满温牛奶。",
          openingHook: "银狼把透明水冷机箱推到刃面前拍拍顶盖。",
          newConfirmed: ["错位：刃把水冷机箱当猫咪恒温饮水机灌满纯牛奶"],
          delegated: [],
          lockedDialogue: [],
          fourBeats: [
            "银狼偷懒骗刃给水冷机箱灌水并立规矩弄坏赔双倍。",
            "刃拧开顶盖倒满温牛奶开机，乳白牛奶泵满透明水冷管。",
            "芝麻酥蹲在机箱旁舔管壁，刃面不改色说它爱喝。",
            "银狼收起抓狂反手亮出顶配整机账单讹走双倍升级费。"
          ],
          openTopics: [],
          questions: [],
          readinessStatus: "ready_for_draft",
          readinessSummary: "四拍齐备"
        };
      }
    };
    const v7Client = new DirectorV7Client({
      baseUrl: "http://127.0.0.1:8081/v1",
      model: DIRECTOR_V7_HYBRID_MODEL
    });
    const turnRes = await v7Client.createTurn({
      turn: {
        creatorContext: { fixedCharacter: "", vertical: "二次元日常喜剧", constraints: "", aspectRatio: "16:9" },
        planState: {
          workingTitle: "",
          narrativeMode: "dramatic",
          premise: "",
          openingPremises: [],
          confirmed: [],
          delegated: [],
          openTopics: [],
          lockedDialogue: [],
          beatPreview: []
        },
        history: [],
        userInput: { freeText: "来一集刃和银狼的居家日常", answers: [], attachmentIds: [] },
        media: []
      },
      libraryBundle: bundle,
      allowModifyExisting: true,
      geminiStage1: { client: mockGeminiForTurn, model: "gemini-4-argon" }
    });
    assert.equal(turnCalls.length, 2, "createTurn must reject cooled-down motif on attempt 1 and pass on attempt 2");
    assert.match(turnCalls[0].prompt, /近期特征梗自动冷却锁/u);
    assert.match(turnCalls[1].prompt, /DIRECTOR_V7_TOPIC_MOTIF_COOLDOWN/u);
    assert.equal(turnRes.data.planPatch.setWorkingTitle, "银狼：点刀哥，你这水冷挺硬核");

    // 1b) 若作者在输入框显式点名「写刃触发丰饶自愈」，冷却锁自动豁免放行（1 次调用直过）
    let explicitAuthorTurnCalls = 0;
    const authorOverrideTurnRes = await v7Client.createTurn({
      turn: {
        creatorContext: { fixedCharacter: "", vertical: "二次元日常喜剧", constraints: "", aspectRatio: "16:9" },
        planState: {
          workingTitle: "",
          narrativeMode: "dramatic",
          premise: "",
          openingPremises: [],
          confirmed: [],
          delegated: [],
          openTopics: [],
          lockedDialogue: [],
          beatPreview: []
        },
        history: [],
        userInput: { freeText: "我就想写一集刃触发丰饶不死冒绿花", answers: [], attachmentIds: [] },
        media: []
      },
      libraryBundle: bundle,
      allowModifyExisting: true,
      geminiStage1: {
        client: {
          async generateJson() {
            explicitAuthorTurnCalls += 1;
            return {
              reply: "收到作者点名，按丰饶自愈展开！",
              workingTitle: "刃：说了别按，只是麻了",
              narrativeMode: "dramatic",
              mechanism: "银狼哄星拿按摩仪给刃理疗，十档电出丰饶绿花复活，刃反手贴回银狼胳膊治手抖。",
              openingHook: "星举着按摩贴片贴在午睡的刃额头上。",
              newConfirmed: ["点名：十档电流电出刃丰饶复活绿花"],
              delegated: [],
              lockedDialogue: [],
              fourBeats: [
                "银狼嫌星吵，塞给星老式按摩仪哄她去给刃抢救。",
                "星开十档把刃电得冒烟躺平。",
                "刃胸口爆出丰饶绿花满血坐起。",
                "刃把贴片糊在银狼胳膊上让星拧十档治手抖。"
              ],
              openTopics: [],
              questions: [],
              readinessStatus: "ready_for_draft",
              readinessSummary: "就绪"
            };
          }
        },
        model: "gemini-4-argon"
      }
    });
    assert.equal(explicitAuthorTurnCalls, 1, "Author explicit motif request must bypass cooldown");
    assert.equal(authorOverrideTurnRes.data.planPatch.setWorkingTitle, "刃：说了别按，只是麻了");

    // 2) createDraft 散句补蓝图分支（needsStage1Blueprint）：首轮撞冷却锁与家务收尾被驳回，次轮换切口直出剧本
    const bpCalls = [];
    const draftWithBpRetry = await v7Client.createDraft({
      draftInput: {
        creatorContext: { fixedCharacter: "", vertical: "二次元日常喜剧", constraints: "", targetDurationSeconds: 80, aspectRatio: "16:9" },
        planState: {
          workingTitle: "",
          narrativeMode: "dramatic",
          premise: "银狼和刃在家带星",
          openingPremises: [],
          confirmed: [],
          delegated: [],
          openTopics: [],
          lockedDialogue: [],
          beatPreview: []
        },
        draftFormat: "sceneScript",
        existingDraft: null,
        revisionInstruction: "",
        media: []
      },
      libraryBundle: bundle,
      activeUiModel: DIRECTOR_V7_HYBRID_MODEL,
      geminiStage1: {
        model: "gemini-4-argon",
        reviewModel: "gemini-4-argon",
        client: {
          async generateJson(opts) {
            bpCalls.push(opts);
            if (bpCalls.length === 1) {
              return {
                title: "刃：又活过来了",
                mechanism: "刃试吃焦饼干触发丰饶自愈冒出绿花，最后被罚去刷碗。",
                openingHook: "银狼递出焦黑饼干。",
                fourBeats: [
                  "1. 起手：银狼递焦饼干。",
                  "2. 升级：刃吃下触发丰饶不死冒小绿花。",
                  "3. 破防：卡芙卡推门看见残局。",
                  "4. 收尾：卡芙卡递过刷碗海绵罚银狼去刷盘子。"
                ],
                endingFreeze: "银狼拿着刷碗海绵乖乖去刷碗。"
              };
            }
            return {
              title: "芝麻酥：门是它堵的，路得我自己让",
              mechanism: "芝麻酥揣爪堵死厨房过道，银狼诱骗失败反被压住手柄，请刃解围却换来饮水机二次封堵。",
              openingHook: "黑猫芝麻酥像门墩堵死厨房门框，银狼端空水杯停在半步外。",
              fourBeats: [
                "1. 起手：银狼双手硬搬芝麻酥却纹丝不动。",
                "2. 升级：银狼晃激光笔诱骗，反被芝麻酥把地上的手柄勾进肚皮下扣押。",
                "3. 干预：刃走过来单手轻松抄起芝麻酥，手柄重见天日。",
                "4. 收尾：刃顺手把芝麻酥放回饮水机正前方完成二次封堵。"
              ],
              endingFreeze: "银狼端着空水杯僵在被堵死的饮水机前，默默转身回沙发。"
            };
          },
          async requestCompletion() {
            return { content: VALID_HSR_SCREENPLAY, finishReason: "STOP" };
          }
        }
      }
    });
    assert.equal(bpCalls.length, 2, "Stage-1 blueprint fallback must retry when hitting cooldown/chore redlines");
    assert.match(bpCalls[0].prompt, /近期特征梗自动冷却锁/u);
    assert.match(bpCalls[1].prompt, /丰饶不死\/自愈复活冒绿光绿花/u);
    assert.equal(draftWithBpRetry.draft.title, "芝麻酥：门是它堵的，路得我自己让");

    // 3) 悬空挂名角色标题硬校验 + 通用初稿/终审提示词同步核验
    library.save({
      series: "星铁",
      kind: "character",
      subject: "流萤",
      facet: "人设与OOC红线",
      detail: "温柔认真的邻家姐姐，穿幽灵睡衣，极度怕虫，爱吃橡木蛋糕卷。"
    });
    const bundleWithFirefly = buildDirectorV7LibraryBundle({ library, series: "星铁" });
    const danglingLeadLint = lintDirectorV7Script(VALID_HSR_SCREENPLAY, {
      libraryBundle: bundleWithFirefly,
      title: "流萤：我的蛋糕卷呢？"
    });
    assert.ok(
      danglingLeadLint.issues.some((i) => i.code === "DIRECTOR_V7_DANGLING_TITLE_CHARACTER"),
      "Title naming a registered character absent from the screenplay must be rejected"
    );
    const validLeadLint = lintDirectorV7Script(VALID_HSR_SCREENPLAY, {
      libraryBundle: bundle,
      title: "银狼：点刀哥，管管你家门神"
    });
    assert.equal(validLeadLint.issues.length, 0);

    const genericDraftPrompt = directorPlanDraftPrompt({
      creatorContext: { fixedCharacter: "银狼", vertical: "二次元Q版轻喜剧", constraints: "", aspectRatio: "16:9" },
      planState: { narrativeMode: "dramatic", confirmed: [], openingPremises: [], lockedDialogue: [] }
    });
    assert.match(genericDraftPrompt, /极简单一主道具直给/u);
    assert.match(genericDraftPrompt, /中段反顺拐 \+ 隐情明拍/u);
    assert.match(genericDraftPrompt, /标题咬死真包袱/u);

    const polishPrompt = directorPlanDraftPolishPrompt({
      creatorContext: { fixedCharacter: "星", vertical: "二次元Q版轻喜剧", constraints: "", aspectRatio: "16:9" },
      planState: { narrativeMode: "dramatic", confirmed: [], openingPremises: [], lockedDialogue: [] },
      initialDraft: {
        title: "星：妈妈，小姨也在垃圾桶里吗",
        storyText: VALID_HSR_SCREENPLAY,
        estimatedSeconds: 82,
        dialogueLines: []
      }
    });
    assert.match(polishPrompt, /核对并修正「悬空标题」/u);
    assert.match(polishPrompt, /漏拍隐情把柄/u);
  } finally {
    library.db?.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("回放 plan-285b4f5c929c4bb3《刃：枕头而已，压不坏》：观众视角藏底牌防首场漏剧透 + 拦截伪冷面替人兜底混关升级十倍顺杆爬回旋镖，同时放行明牌博弈合法反例", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "v7-pillow-punchup-"));
  const library = seedStarRailLibrary(tmpDir);
  try {
    library.save({
      series: "星铁",
      kind: "character",
      subject: "流萤",
      facet: "人设与OOC红线",
      detail: "家中的温柔小辈姐姐（穿带发箍的浅色幽灵睡衣），真诚体贴，称呼刃为「阿刃」、星为「阿星」。"
    });
    const { findStyleBiblePreset } = await import("../src/director-plan-style-bibles.js");
    const preset = findStyleBiblePreset("comedy-contrast-45ep");
    assert.match(preset.content, /按题型控底牌/u);
    assert.match(preset.content, /多元高能收口/u);
    assert.doesNotMatch(preset.content, /泡芙|苦茶/u);

    const spoilerSoftDraft = `**1　内　客厅沙发前　日　（0–22 秒）**

客厅茶几上摆着一盘刚出炉的大泡芙，盘边空了一块。沙发软垫正中央放着一只蓬松方抱枕，缠着白绷带的圆滚滚黑猫芝麻酥端端正正卧在抱枕顶上，纹丝不动。
穿白色小幽灵连帽睡衣的星光着小脚站在沙发前，两只小短手死死揪住抱枕一角使劲往外拽。

> 星：芝麻酥，快起来呀！
> 芝麻酥：喵～
> 星：再坐下去要爆浆啦！

刃双手抱胸从客厅走廊走过来，停在沙发侧面，冷脸沉声开口。

> 刃：别拽它。

**2　内　客厅沙发前　日　（22–48 秒）**

星猛地转过身看向刃，小手指着凹成小坑的大抱枕告状。

> 星：二舅，芝麻酥太重啦！底下要压扁啦！
> 刃：没胖。枕头而已，压不坏。我掀开给你看。

星连忙扑上前，两只小短手死死向下压平按紧抱枕的两个底角。

> 星：别掀！压扁一点更软和！

**3　内　客厅茶几与沙发间　日　（48–82 秒）**

穿浅色发箍幽灵睡衣的流萤端着小茶盘从厨房门走出来，停在茶几旁数了数泡芙。

> 流萤：阿星，少了一个大泡芙，你看见了吗？

星两只小手背到身后，脖颈竖直、脸庞沿水平方向左右快速转头摇头。刃单手抄起芝麻酥抱进臂弯，另一只手一把抓起大抱枕猛地掀开。

> 刃：看清楚，根本没压——

沙发坐垫正中央贴着一只被压成圆薄饼的大泡芙。流萤惊讶地眨了眨眼，从茶几纸巾盒抽出一张干净纸巾递向刃。

> 流萤：阿刃，想吃直接跟我说呀。藏抱枕底下，会被芝麻酥坐扁的。

刃斜眼瞥了瞥角落里的星，面无表情捏起那块压成薄饼的扁泡芙一口咽了下去，冷着脸吐出四个字。

> 刃：喜欢吃扁的。`;

    const upgradedStoryText = `**1　内　客厅沙发前　日　（0–22 秒）**

沙发软垫正中央放着一只深陷下去的蓬松方抱枕，缠着白绷带的圆滚滚黑猫芝麻酥端端正正卧在抱枕顶上，纹丝不动。
穿白色小幽灵连帽睡衣的星光着小脚站在沙发前，两只小短手死死揪住抱枕一角使劲往外拽，小脸憋得通红。

> 星：芝麻酥，快起来呀！
> 芝麻酥：喵～
> 星：再坐下去要压坏啦！

刃双手抱胸从客厅走廊走过来，停在沙发侧面，冷脸沉声开口。

> 刃：别拽它。

**2　内　客厅沙发前　日　（22–48 秒）**

星猛地转过身看向刃，小手指着凹成小坑的大抱枕急出奶音哭腔。

> 星：二舅，芝麻酥太重啦！底下要扁啦！
> 刃：没胖。枕头而已，压不坏。我掀开给你看。

星瞬间变成 O_O 空白圆圈眼，连忙俯身趴上沙发沿，两只小短手死死向下压平按紧抱枕两个底角。

> 星：别掀！压扁一点更软和！

**3　内　客厅茶几与沙发间　日　（48–85 秒）**

穿浅色发箍幽灵睡衣的流萤端着一盘刚出炉的大泡芙从厨房走出来放在茶几上，低头一数，疑惑看向星。

> 流萤：阿星，少了一个大泡芙，你看见了吗？

星立刻站直背起小手，脖颈竖直、脸庞沿水平方向左右快速转头摇头。刃只顾盯着抱枕较真，弯腰抄起芝麻酥夹进臂弯，一把掀开大抱枕。

> 刃：看清楚，根本没压——

沙发垫正中央赫然贴着一只压成圆薄饼的大泡芙，抱枕底面印着白奶油圆印。流萤恍然大悟地轻叹一口气，体贴递过纸巾。

> 流萤：阿刃，想吃直接跟我说呀。

刃瞥了一眼捂嘴缩在角落的星，面无表情捏起扁泡芙一口硬咽下去，冷脸死撑。

> 刃：喜欢吃扁的。

流萤眼睛一亮，双手拿起茶盘底对着盘里剩下五个完好的大泡芙啪地一下全按成薄饼，笑盈盈推到刃面前。

> 流萤：那这盘我也帮阿刃全压好啦！

刃单手抱着狂打呼噜的芝麻酥，盯着眼前一整盘奶油薄饼变成 O_O 空白圆圈眼，额角滑下一滴冷汗定格切黑。`;

    const stage2Calls = [];
    const polishCalls = [];
    const mockGemini = {
      config: {
        model: "gemini-4-neon",
        thinkingLevel: "low",
        stages: {
          storyPlanner: { model: "gemini-4-argon", thinkingLevel: "low" },
          storyPlannerReview: { model: "gemini-4-argon", thinkingLevel: "low" }
        }
      },
      async requestCompletion(opts) {
        if (opts.responseMimeType === "text/plain") {
          stage2Calls.push(opts);
          return {
            content: stage2Calls.length === 1 ? spoilerSoftDraft : VALID_HSR_SCREENPLAY,
            finishReason: "stop",
            usage: { promptTokens: 200, completionTokens: 350, totalTokens: 550 }
          };
        }
        polishCalls.push(opts);
        if (polishCalls.length === 1) {
          return {
            content: JSON.stringify({
              storySoul: {
                coreIntent: "冷面二舅刃为护短爱猫强掀抱枕自证压不坏，反替偷藏泡芙的星背锅嘴硬喜欢吃扁的，结果被真诚当真的流萤把整盘好泡芙全拍扁加倍投喂。",
                signatureMoment: "流萤笑盈盈拿茶盘底把剩下五个完好大泡芙啪地全压成薄饼推到刃面前，刃抱猫变成 O_O 空白圆圈眼。"
              },
              creativeEdits: [
                {
                  beatLabel: "第 1 场 · 观众视角藏底牌",
                  beforeAnchor: "客厅茶几上摆着一盘刚出炉的大泡芙，盘边空了一块。",
                  diagnosis: "初稿第 1 秒拍出少一块泡芙且第 15 秒喊出要爆浆啦，过早泄底第 3 场掀抱枕悬念。",
                  upgradePlan: "隐去第 1 场茶几泡芙盘与爆浆台词，只拍星死拽压着芝麻酥的深凹抱枕喊要压坏啦，留到第 3 场流萤端盘清点与刃掀枕头同秒揭底。",
                  expectedEffect: "观众前 50 秒跟着刃一起疑惑星在死护什么，掀开抱枕瞬间笑点集中爆发。"
                },
                {
                  beatLabel: "第 3 场 · 顺杆爬十倍反噬尾刀",
                  beforeAnchor: "刃：喜欢吃扁的。",
                  diagnosis: "初稿停在刃替外甥女吞下一块扁泡芙嘴硬一句混过关，属于无痛替人兜底的伪冷面温情软收尾。",
                  upgradePlan: "让真诚温柔的流萤 100% 字面当真，当场拿茶盘底把盘里剩下五个好泡芙全压扁推给刃兑现。",
                  expectedEffect: "把慈祥二舅护短小品拔高为死要面子招来整盘薄饼暴击的参考片爆款回旋镖。"
                }
              ],
              cuts: [],
              auditSummary: "隐藏首场泡芙剧透延迟至第三场同秒揭底，并顺着刃的嘴硬补齐流萤按扁整盘泡芙的十倍顺杆爬回旋镖。",
              title: "刃：枕头而已，压不坏",
              storyText: upgradedStoryText,
              estimatedSeconds: 85,
              suggestedFixedCharacter: "",
              suggestedVertical: "",
              dialogueLines: [
                { speaker: "星", line: "芝麻酥，快起来呀！" },
                { speaker: "芝麻酥", line: "喵～" },
                { speaker: "星", line: "再坐下去要压坏啦！" },
                { speaker: "刃", line: "别拽它。" },
                { speaker: "星", line: "二舅，芝麻酥太重啦！底下要扁啦！" },
                { speaker: "刃", line: "没胖。枕头而已，压不坏。我掀开给你看。" },
                { speaker: "星", line: "别掀！压扁一点更软和！" },
                { speaker: "流萤", line: "阿星，少了一个大泡芙，你看见了吗？" },
                { speaker: "刃", line: "看清楚，根本没压——" },
                { speaker: "流萤", line: "阿刃，想吃直接跟我说呀。" },
                { speaker: "刃", line: "喜欢吃扁的。" },
                { speaker: "流萤", line: "那这盘我也帮阿刃全压好啦！" }
              ],
              aiFilledDetails: ["延迟揭底泡芙", "流萤按扁整盘泡芙顺杆爬兑现"],
              notes: ["终审升级完成"],
              auditItems: [
                { dimension: "首尾闭环与连续性", status: "passed", finding: "通过", action: "无须修改" },
                { dimension: "外貌、物理设定与 OOC 红线", status: "passed", finding: "通过", action: "无须修改" },
                { dimension: "去硬塞老梗与强行道具", status: "passed", finding: "通过", action: "无须修改" },
                { dimension: "黄金开场与收尾节奏", status: "revised", finding: "首场漏泡芙底牌且结尾单句嘴硬混关", action: "藏底牌至第三场并追加流萤按扁整盘泡芙顺杆爬反噬" },
                { dimension: "精简台词与视听翻译", status: "passed", finding: "通过", action: "无须修改" }
              ]
            }),
            finishReason: "stop",
            usage: { promptTokens: 400, completionTokens: 600, totalTokens: 1000 }
          };
        }
        // 合法反例：明牌博弈且结尾已有实质代价落地的剧本应允许 creativeEdits: [] 原样 retained
        return {
          content: JSON.stringify({
            storySoul: {
              coreIntent: "高冷猫奴刃坚称堵门黑猫自己会挪，却被地砖两厘米擦痕与卡芙卡早六点半晨练排班温柔处刑。",
              signatureMoment: "地砖正中央两厘米油亮猫形擦痕特写与刃冒冷汗死撑没胖。"
            },
            creativeEdits: [],
            cuts: [],
            auditSummary: "明牌堵门困局无首场暗藏剧透，结尾晨练排班代价明确，原样保留冷面狠劲。",
            title: "银狼：点刀哥，管管你家门神",
            storyText: VALID_HSR_SCREENPLAY,
            estimatedSeconds: 82,
            suggestedFixedCharacter: "",
            suggestedVertical: "",
            dialogueLines: [
              { speaker: "星", line: "芝麻酥，让让～" },
              { speaker: "银狼", line: "大懒虫，自己搬。" },
              { speaker: "银狼", line: "地板滑。" },
              { speaker: "刃", line: "乖。它自己会挪。" },
              { speaker: "银狼", line: "点刀哥，它挪了个寂寞。" },
              { speaker: "刃", line: "没胖。" },
              { speaker: "卡芙卡", line: "宝贝，回去睡。阿刃，明早六点半带猫跑圈。" }
            ],
            aiFilledDetails: [],
            notes: [],
            auditItems: [
              { dimension: "首尾闭环与连续性", status: "passed", finding: "通过", action: "无须修改" },
              { dimension: "外貌、物理设定与 OOC 红线", status: "passed", finding: "通过", action: "无须修改" },
              { dimension: "去硬塞老梗与强行道具", status: "passed", finding: "通过", action: "无须修改" },
              { dimension: "黄金开场与收尾节奏", status: "passed", finding: "通过", action: "无须修改" },
              { dimension: "精简台词与视听翻译", status: "passed", finding: "通过", action: "无须修改" }
            ]
          }),
          finishReason: "stop",
          usage: { promptTokens: 400, completionTokens: 300, totalTokens: 700 }
        };
      }
    };

    const localLoopbackV7 = new DirectorV7Client({
      baseUrl: "http://127.0.0.1:8081/v1",
      model: DIRECTOR_V7_HYBRID_MODEL,
      loraModel: "qwen4-director-v7-lora",
      localLifecycle: { canAutoManage: () => true, withLocalServer: async () => {} }
    });
    const workflow = new WorkflowService({
      clients: { Gemini: mockGemini, DirectorV7: localLoopbackV7 },
      directorPlanLibrary: library,
      stageDefaults: {
        storyPlanner: { provider: DIRECTOR_V7_PROVIDER, model: DIRECTOR_V7_HYBRID_MODEL, maxCompletionTokens: 16384 },
        storyPlannerReview: { provider: "Gemini", model: "gemini-4-argon", maxCompletionTokens: 16384 }
      }
    });

    const pillowPlanState = {
      schemaVersion: "story_plan_state/1.0",
      workingTitle: "刃：枕头而已，压不坏",
      narrativeMode: "dramatic",
      premise: "星偷藏泡芙进沙发抱枕下被芝麻酥坐住，刃护猫强掀抱枕替星背锅嘴硬喜欢吃扁的。",
      openingPremises: [],
      confirmed: [
        { id: "D1", topic: "起手", statement: "星藏泡芙进抱枕下被芝麻酥坐住", source: "ai_topic" },
        { id: "D2", topic: "收尾", statement: "刃吞下扁泡芙说喜欢吃扁的", source: "ai_topic" }
      ],
      delegated: [],
      lockedDialogue: [],
      openTopics: [],
      beatPreview: [
        { order: 1, label: "立钩", summary: "星死拽压着芝麻酥的抱枕", status: "confirmed", approxSeconds: 20 },
        { order: 2, label: "护短", summary: "刃坚称压不坏要掀开", status: "confirmed", approxSeconds: 25 },
        { order: 3, label: "掀底", summary: "流萤数泡芙时刃掀出扁泡芙", status: "confirmed", approxSeconds: 20 },
        { order: 4, label: "收尾", summary: "刃吃掉扁泡芙嘴硬", status: "confirmed", approxSeconds: 18 }
      ]
    };

    const upgradedRes = await workflow.createDirectorPlanDraft({
      series: "星铁",
      enableFinalReview: true,
      creatorContext: { fixedCharacter: "星，Q版幼崽", vertical: "星铁日常轻喜剧", targetDurationSeconds: 82 },
      planState: pillowPlanState
    });

    assert.match(stage2Calls[0].systemPrompt, /按题型控底牌（观众视角藏底牌仅限暗藏揭底戏）/u);
    assert.match(stage2Calls[0].systemPrompt, /多元高能落点（破无痛兜底混关）/u);
    assert.doesNotMatch(stage2Calls[0].systemPrompt, /泡芙|苦茶/u);
    assert.match(polishCalls[0].systemPrompt, /砍首场剧透（观众视角藏底牌 · 仅针对暗藏揭底戏）/u);
    assert.match(polishCalls[0].systemPrompt, /伪冷面温情小品收尾/u);
    assert.match(polishCalls[0].systemPrompt, /6 种合法形态/u);
    assert.doesNotMatch(polishCalls[0].systemPrompt, /泡芙|苦茶/u);
    assert.match(polishCalls[0].prompt, /伪冷面温情兜底混关/u);
    assert.match(polishCalls[0].prompt, /第 1 场必说的字面禁令载体词/u);
    assert.equal(upgradedRes.draft.finalReview.reviewOutcome, "revised");
    assert.doesNotMatch(upgradedRes.draft.storyText.split("**2")[0], /泡芙|爆浆/u);
    assert.match(upgradedRes.draft.storyText, /那这盘我也帮阿刃全压好啦/u);

    const counterRes = await workflow.createDirectorPlanDraft({
      series: "星铁",
      enableFinalReview: true,
      creatorContext: { fixedCharacter: "星，Q版幼崽", vertical: "星铁日常轻喜剧", targetDurationSeconds: 82 },
      planState: {
        ...pillowPlanState,
        workingTitle: "银狼：点刀哥，管管你家门神",
        premise: "芝麻酥堵住推拉门，只有刃抱得动，挪走又爬回，卡芙卡排早六点半晨练。"
      }
    });
    assert.equal(counterRes.draft.finalReview.reviewOutcome, "retained");
    assert.deepEqual(counterRes.draft.finalReview.creativeEdits, []);
  } finally {
    library.db?.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("回放 plan-60acf5b93c774407《哥伦比娅：砸碎就不是一个了》：0.5分精修三项通用规则（寡言呆萌角色去逻辑解说化 + 物理受阻二次笨拙硬磕 + 标题藏半手不泄中段底牌）零剧情锚定闭环，且不误伤健谈角色合法反例", async () => {
  const { findStyleBiblePreset } = await import("../src/director-plan-style-bibles.js");
  const {
    DIRECTOR_PLAN_DRAFT_POLISH_SYSTEM_PROMPT,
    directorPlanDraftPrompt,
    directorPlanDraftPolishPrompt
  } = await import("../src/director-plan-prompts.js");

  const comedyBible = findStyleBiblePreset("comedy-contrast-45ep");
  assert.ok(comedyBible);
  assert.match(comedyBible.content, /物理受阻必演二次硬磕/u);
  assert.match(comedyBible.content, /去规则解说化/u);
  assert.match(comedyBible.content, /严禁把第 2–4 场钻空子解法或反转底牌句直接搬上标题泄底/u);
  assert.doesNotMatch(comedyBible.content, /泡芙|苦茶|面包|木槌|勺柄/u);

  const genericDraftPrompt = directorPlanDraftPrompt({
    creatorContext: { fixedCharacter: "哥伦比娅", vertical: "二次元Q版轻喜剧", constraints: "", aspectRatio: "16:9" },
    planState: { narrativeMode: "dramatic", confirmed: [], openingPremises: [], lockedDialogue: [] }
  });
  assert.match(genericDraftPrompt, /物理受阻二次硬磕/u);
  assert.match(genericDraftPrompt, /寡言角色去解说化/u);
  assert.match(genericDraftPrompt, /标题咬死真包袱且藏半手不泄底/u);
  assert.doesNotMatch(genericDraftPrompt, /泡芙|苦茶|面包|木槌|勺柄/u);
  assert.doesNotMatch(DIRECTOR_PLAN_DRAFT_POLISH_SYSTEM_PROMPT, /泡芙|苦茶|面包|木槌|勺柄/u);

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "v7-columbina-polish-"));
  const dbPath = path.join(tmpDir, "library.sqlite");
  const library = new DirectorPlanLibrary(dbPath, randomBytes(32));
  library.addSeries("原神");
  try {
    library.save({
      series: "原神",
      kind: "character",
      subject: "哥伦比娅",
      facet: "人设与OOC红线",
      detail: "空灵软萌吃货、极其惜字如金、天然呆字面执行者；台词控制在 10 字以内短句或单字微应答，绝不长篇解释自己的逻辑。",
      aliases: ["小鸽子"],
      terms: ["哥伦比娅"],
      alwaysInclude: true
    });
    library.save({
      series: "原神",
      kind: "character",
      subject: "爱诺",
      facet: "人设与OOC红线",
      detail: "元气发明家手痒熊孩子，语速明快外放，爱拍胸脯保证却常在火力或机关细节翻车。",
      aliases: [],
      terms: ["爱诺"],
      alwaysInclude: true
    });
    library.save({
      series: "原神",
      kind: "character",
      subject: "菈乌玛",
      facet: "人设与OOC红线",
      detail: "温柔操心监护人，说话轻声细语，从不粗暴吼骂体罚，总用温和微笑顺水推舟收束闹剧。",
      aliases: [],
      terms: ["菈乌玛"],
      alwaysInclude: true
    });

    const stage2Calls = [];
    const polishCalls = [];
    const initialBreadScript = `**1　内　厨房　日　（0–20 秒）**

厨房木餐桌中央摆着一颗脸盆大的深褐色巨型圆面包。哥伦比娅坐在餐椅上双手环抱面包底部，头顶浮现白色云朵回忆气泡，迷你Q版菈乌玛竖起一根食指叮嘱。

> 菈乌玛：饭前，只能吃一个面包哦。

白色云朵气泡消散。爱诺在餐桌右侧叉腰拍胸口。

> 爱诺：放心！没切开，绝对是一个！

> 哥伦比娅：没连着。是一个。

**2　内　厨房　日　（20–47 秒）**

哥伦比娅低头一口咬在巨型面包侧皮上，发出清脆的「咚」一声闷响，默默松嘴退后半寸。

> 爱诺：怕烤不熟，爱诺开了三倍大火……

> 哥伦比娅：咬不动。

爱诺拉开橱柜抽屉抱出一把大木槌举到桌边比划。

> 爱诺：没事！爱诺帮你一锤砸开吃！

哥伦比娅双手死死向下压紧巨型面包顶部护在臂弯下，轻轻摇头。

> 哥伦比娅：砸碎，就不是一个了。

**3　内　厨房　日　（47–78 秒）**

菈乌玛端着熟果篮推门进来，目光落在巨型面包上停住。哥伦比娅双手托着完整硬壳圆面包仰脸看向门边。

> 哥伦比娅：你说，只能吃一个。

菈乌玛沉默两秒，露出温和微笑转身退到门槛处回望两人。

> 菈乌玛：吃完这一个，我们再开晚饭。

爱诺捂住肚子垮下肩膀，哥伦比娅把额头抵在硬邦邦的面包壳上。

> 爱诺：爱诺现在去拿木槌还来得及吗……

> 哥伦比娅：不准砸碎。`;

    const talkativeValidScript = `**1　内　工坊餐厅　日　（0–22 秒）**

工坊木桌上摆着一只严丝合缝的黄铜糖果罐，爱诺双手抓着罐盖用力拧了一下没拧动，当即跳上椅子把罐子夹在膝盖间憋红脸连拧两圈，手一滑仰面坐回椅垫上。

> 爱诺：奇了怪了！我明明没上死锁呀！

菈乌玛端着水壶走过桌边，低头看了一眼罐身上的卡扣。

> 菈乌玛：饭前糖果罐会自动锁住哦。

**2　内　工坊餐厅　日　（22–52 秒）**

爱诺眼珠一转，转身抓起桌上的长柄木勺塞进罐盖边缘，先单手往下压到勺柄微弯，又不甘心整个人挂在勺把上悬空晃了两下脚丫，黄铜罐纹丝不动。

> 爱诺：只要我把盖子撬松半毫米，就不算拆锁对不对！

哥伦比娅坐在桌对面捧着茶杯，指尖轻轻点了点罐底贴着的字条。

> 哥伦比娅：反了。

**3　内　工坊餐厅　日　（52–78 秒）**

菈乌玛微笑着走过来，顺手把罐盖往顺时针方向轻轻一推，盖子啪嗒一声弹开——原来爱诺刚才是往上锁方向死拧了三圈，把里面的蜜糖块全震碎成了糖粉。

> 菈乌玛：既然变成冲水糖粉了，今晚就泡苦荞茶喝吧。

爱诺趴在桌沿望着一罐碎粉僵住，哥伦比娅端起空杯递到罐边。

> 爱诺：我刚才那三圈白使劲啦！`;

    const mockGemini = {
      async requestCompletion(opts) {
        if (opts.responseMimeType === "text/plain") {
          stage2Calls.push(opts);
          const isCounter = /黄铜糖果罐/u.test(opts.prompt);
          return {
            content: isCounter ? talkativeValidScript : initialBreadScript,
            finishReason: "stop",
            usage: { promptTokens: 320, completionTokens: 260, totalTokens: 580 }
          };
        }
        polishCalls.push(opts);
        const isCounter = /黄铜糖果罐/u.test(opts.prompt);
        if (isCounter) {
          return {
            content: JSON.stringify({
              storySoul: {
                coreIntent: "爱诺嘴上拍胸脯懂机关，身体却不信邪连拧带挂把糖果罐反锁得更死，在温柔家长随手一推下降维破功。",
                signatureMoment: "爱诺整个人挂在木勺柄上悬空晃脚丫，黄铜糖果罐纹丝不动。"
              },
              creativeEdits: [],
              cuts: [],
              auditSummary: "初稿标题锚定首场钩子未泄底，物理受阻已有两拍笨拙硬磕，活泼角色爱诺台词鲜活、哥伦比娅仅两字冷面点题，原样放行。",
              title: "爱诺：我明明没上死锁呀",
              storyText: talkativeValidScript,
              estimatedSeconds: 78,
              suggestedFixedCharacter: "",
              suggestedVertical: "",
              dialogueLines: [
                { speaker: "爱诺", line: "奇了怪了！我明明没上死锁呀！" },
                { speaker: "菈乌玛", line: "饭前糖果罐会自动锁住哦。" },
                { speaker: "爱诺", line: "只要我把盖子撬松半毫米，就不算拆锁对不对！" },
                { speaker: "哥伦比娅", line: "反了。" },
                { speaker: "菈乌玛", line: "既然变成冲水糖粉了，今晚就泡苦荞茶喝吧。" },
                { speaker: "爱诺", line: "我刚才那三圈白使劲啦！" }
              ],
              aiFilledDetails: [],
              notes: [],
              auditItems: [
                { dimension: "首尾闭环与连续性", status: "passed", finding: "通过", action: "无须修改" },
                { dimension: "外貌、物理设定与 OOC 红线", status: "passed", finding: "通过", action: "无须修改" },
                { dimension: "去硬塞老梗与强行道具", status: "passed", finding: "通过", action: "无须修改" },
                { dimension: "黄金开场与收尾节奏", status: "passed", finding: "通过", action: "无须修改" },
                { dimension: "精简台词与视听翻译", status: "passed", finding: "通过", action: "无须修改" }
              ]
            }),
            finishReason: "stop",
            usage: { promptTokens: 360, completionTokens: 280, totalTokens: 640 }
          };
        }

        const polishedBreadScript = `**1　内　厨房　日　（0–20 秒）**

厨房木餐桌中央摆着一颗脸盆大的深褐色巨型圆面包。哥伦比娅坐在餐椅上双手环抱面包底部，头顶浮现白色云朵回忆气泡，迷你Q版菈乌玛竖起一根食指叮嘱。

> 菈乌玛：饭前，只能吃一个面包哦。

白色云朵气泡消散。爱诺在餐桌右侧叉腰拍胸口。

> 爱诺：放心！没切开，绝对是一个！

> 哥伦比娅：是一个。

**2　内　厨房　日　（20–48 秒）**

哥伦比娅低头一口咬在巨型面包侧皮上，发出清脆的「咚」一声闷响，牙齿滑开退后半寸；她眨了下眼不信邪，双手抱紧面包底座歪过脑袋换个凸角再使劲一啃，整张小脸抵着硬壳滑弹开，面包皮连白印都没留下。

> 爱诺：怕烤不熟，我开了三倍大火……

> 哥伦比娅：咬不动。

爱诺拉开橱柜抽屉抱出一把大木槌举到桌边比划。

> 爱诺：没事！我帮你一锤砸开吃！

哥伦比娅双手死死向下压紧巨型面包顶部护在臂弯下，头顶浮现一只白色云朵气泡——气泡里迷你木槌落下，一颗圆面包啪地碎成四五块带叉号的小块。她轻轻摇头。

> 哥伦比娅：会变多。

> 爱诺：啊？砸开就不算一个啦？

> 哥伦比娅：嗯。

**3　内　厨房　日　（48–78 秒）**

菈乌玛端着熟果篮推门进来，目光落在巨型面包上停住。哥伦比娅双手托着完整硬壳圆面包仰脸看向门边。

> 哥伦比娅：你说，只能吃一个。

菈乌玛沉默两秒，露出温和微笑转身退到门槛处回望两人。

> 菈乌玛：吃完这一个，我们再开晚饭。

爱诺捂住肚子垮下肩膀，哥伦比娅把额头抵在硬邦邦的面包壳上。

> 爱诺：我现在去拿木槌还来得及吗……

> 哥伦比娅：不准砸。`;

        return {
          content: JSON.stringify({
            storySoul: {
              coreIntent: "哥伦比娅为了多吃钻「饭前只能吃一个」的字面空子烤出巨无霸面包，却在咬不动甚至开不了晚饭时比家长还死心眼地守护这「一个」不能变多。",
              signatureMoment: "哥伦比娅双手捧着啃不动的脸盆大硬壳圆面包，把额头抵在硬壳上平静吐出「不准砸」。"
            },
            creativeEdits: [
              {
                beatLabel: "第 2 场 · 啃硬壳补足不信邪二次笨拙硬磕",
                beforeAnchor: "哥伦比娅低头一口咬在巨型面包侧皮上，发出清脆的「咚」一声闷响，默默松嘴退后半寸。",
                diagnosis: "初稿面对物理受阻只咬了 1 下就立刻停嘴报咬不动，缺少不信邪换角度二次硬磕的肉体喜剧过程。",
                upgradePlan: "补足第一口咚声滑开后，哥伦比娅眨眼不信邪、双手抱紧底座歪头换凸角使劲再啃第二下却整张小脸滑弹开的两拍动作递进。",
                expectedEffect: "巨型铁壳的物理绝望感与呆萌执念一眼看穿，笑点更扎实。"
              },
              {
                beatLabel: "第 1–2 场 · 寡言呆萌角色去规则解说化并理顺搭档自称",
                beforeAnchor: "> 哥伦比娅：砸碎，就不是一个了。",
                diagnosis: "哥伦比娅人设极其惜字如金，替观众说出「砸碎，就不是一个了」显得像规则解说员，且爱诺连续每句机械复读名字自称。",
                upgradePlan: "将哥伦比娅的推理句削成头顶迷你碎块打叉气泡配三字冷面断语「会变多。」，由嘴快的爱诺追问点破逻辑，并把爱诺连续自称自然改为「我」。",
                expectedEffect: "哥伦比娅呆萌惜字如金的神韵拉满，两人一冷一热语感更像活人对话。"
              }
            ],
            cuts: [],
            auditSummary: "修正中段泄底标题为首场规矩钩子，补足啃硬壳二次笨拙硬磕，并将哥伦比娅的漏洞推理句削成迷你气泡加三字断语。",
            title: "哥伦比娅：饭前，只能吃一个",
            storyText: polishedBreadScript,
            estimatedSeconds: 78,
            suggestedFixedCharacter: "",
            suggestedVertical: "",
            dialogueLines: [
              { speaker: "菈乌玛", line: "饭前，只能吃一个面包哦。" },
              { speaker: "爱诺", line: "放心！没切开，绝对是一个！" },
              { speaker: "哥伦比娅", line: "是一个。" },
              { speaker: "爱诺", line: "怕烤不熟，我开了三倍大火……" },
              { speaker: "哥伦比娅", line: "咬不动。" },
              { speaker: "爱诺", line: "没事！我帮你一锤砸开吃！" },
              { speaker: "哥伦比娅", line: "会变多。" },
              { speaker: "爱诺", line: "啊？砸开就不算一个啦？" },
              { speaker: "哥伦比娅", line: "嗯。" },
              { speaker: "哥伦比娅", line: "你说，只能吃一个。" },
              { speaker: "菈乌玛", line: "吃完这一个，我们再开晚饭。" },
              { speaker: "爱诺", line: "我现在去拿木槌还来得及吗……" },
              { speaker: "哥伦比娅", line: "不准砸。" }
            ],
            aiFilledDetails: [],
            notes: [],
            auditItems: [
              { dimension: "首尾闭环与连续性", status: "passed", finding: "通过", action: "无须修改" },
              { dimension: "外貌、物理设定与 OOC 红线", status: "revised", finding: "消除寡言角色逻辑解说句与连续机械第三人称自称", action: "哥伦比娅改为3字断语配气泡，爱诺自然用我" },
              { dimension: "去硬塞老梗与强行道具", status: "passed", finding: "通过", action: "无须修改" },
              { dimension: "黄金开场与收尾节奏", status: "revised", finding: "补足物理受阻二次硬磕并修正中段泄底标题", action: "标题改为首场规矩钩子，第2场补二次换角啃硬壳" },
              { dimension: "精简台词与视听翻译", status: "passed", finding: "通过", action: "无须修改" }
            ]
          }),
          finishReason: "stop",
          usage: { promptTokens: 420, completionTokens: 350, totalTokens: 770 }
        };
      }
    };

    const localLoopbackV7 = new DirectorV7Client({
      baseUrl: "http://127.0.0.1:8081/v1",
      model: DIRECTOR_V7_HYBRID_MODEL,
      loraModel: "qwen4-director-v7-lora",
      localLifecycle: { canAutoManage: () => true, withLocalServer: async () => {} }
    });
    const workflow = new WorkflowService({
      clients: { Gemini: mockGemini, DirectorV7: localLoopbackV7 },
      directorPlanLibrary: library,
      stageDefaults: {
        storyPlanner: { provider: DIRECTOR_V7_PROVIDER, model: DIRECTOR_V7_HYBRID_MODEL, maxCompletionTokens: 16384 },
        storyPlannerReview: { provider: "Gemini", model: "gemini-4-argon", maxCompletionTokens: 16384 }
      }
    });

    const breadPlanState = {
      schemaVersion: "story_plan_state/1.0",
      workingTitle: "哥伦比娅：砸碎就不是一个了",
      narrativeMode: "dramatic",
      premise: "菈乌玛规定饭前只能吃一个麦香面包，哥伦比娅与爱诺烤了脸盆大独个硬壳巨型面包，反被自己的字面规矩焊死。",
      openingPremises: [],
      confirmed: [
        { id: "D1", topic: "核心主角", statement: "哥伦比娅×爱诺×菈乌玛，字面卡Bug烤巨无霸独个面包反噬", source: "author" }
      ],
      delegated: [],
      lockedDialogue: [],
      openTopics: [],
      beatPreview: [
        { order: 1, label: "起手困局", summary: "哥伦比娅抱脸盆大巨无霸圆面包核对饭前只能吃一个的家规", status: "confirmed", approxSeconds: 20 },
        { order: 2, label: "加码错位", summary: "三倍大火烤成硬壳咬不动，爱诺拿木槌想砸开被哥伦比娅护住拒绝", status: "confirmed", approxSeconds: 27 },
        { order: 3, label: "局面失控", summary: "菈乌玛推门看见巨型面包停住脚步", status: "confirmed", approxSeconds: 15 },
        { order: 4, label: "反转定格", summary: "菈乌玛温柔准许吃完这一个再开晚饭，哥伦比娅抵着硬壳不准砸", status: "confirmed", approxSeconds: 16 }
      ]
    };

    const polishPromptSample = directorPlanDraftPolishPrompt({
      creatorContext: { fixedCharacter: "哥伦比娅", vertical: "原神日常轻喜剧", targetDurationSeconds: 78 },
      planState: breadPlanState,
      initialDraft: {
        title: "哥伦比娅：砸碎就不是一个了",
        storyText: initialBreadScript,
        estimatedSeconds: 78,
        dialogueLines: []
      }
    });
    assert.match(polishPromptSample, /核对并修正「悬空标题」与「中段包袱泄底标题」/u);
    assert.match(polishPromptSample, /物理受阻「试 1 下就嘴说放弃」/u);
    assert.match(polishPromptSample, /寡言呆萌角色越界讲推理句/u);

    const upgradedBread = await workflow.createDirectorPlanDraft({
      series: "原神",
      enableFinalReview: true,
      creatorContext: { fixedCharacter: "哥伦比娅", vertical: "原神日常轻喜剧", targetDurationSeconds: 78 },
      planState: breadPlanState
    });

    assert.match(stage2Calls[0].systemPrompt, /物理受阻必演二次笨拙硬磕/u);
    assert.match(stage2Calls[0].systemPrompt, /寡言\/呆萌角色去逻辑解说化/u);
    assert.doesNotMatch(stage2Calls[0].systemPrompt, /泡芙|苦茶|面包|木槌|勺柄/u);
    assert.doesNotMatch(polishCalls[0].systemPrompt, /泡芙|苦茶|面包|木槌|勺柄/u);

    assert.equal(upgradedBread.draft.title, "哥伦比娅：饭前，只能吃一个");
    assert.doesNotMatch(upgradedBread.draft.title, /砸碎/u);
    assert.equal(upgradedBread.draft.finalReview.reviewOutcome, "revised");
    assert.doesNotMatch(upgradedBread.draft.storyText, /砸碎，就不是一个了/u);
    assert.match(upgradedBread.draft.storyText, /换个凸角再使劲一啃/u);
    assert.match(upgradedBread.draft.storyText, /> 哥伦比娅：会变多。/u);

    // 合法反例：原本健谈活泼的爱诺说条件句不被误伤、首场钩子标题不误改、已有两拍硬磕原样放行
    const validCounter = await workflow.createDirectorPlanDraft({
      series: "原神",
      enableFinalReview: true,
      creatorContext: { fixedCharacter: "爱诺", vertical: "原神日常轻喜剧", targetDurationSeconds: 78 },
      planState: {
        ...breadPlanState,
        workingTitle: "爱诺：我明明没上死锁呀",
        premise: "爱诺硬拧自动上锁的黄铜糖果罐反锁三圈把糖震成粉，菈乌玛顺手推开拿去泡苦荞茶。",
        beatPreview: [
          { order: 1, label: "立钩", summary: "爱诺拧不开黄铜糖果罐跳上椅子夹膝连拧两圈滑坐", status: "confirmed", approxSeconds: 22 },
          { order: 2, label: "加码", summary: "爱诺拿长柄木勺压弯又挂上去悬空晃脚，哥伦比娅冷面指字条说反了", status: "confirmed", approxSeconds: 30 },
          { order: 3, label: "收口", summary: "菈乌玛顺手推开盖子发现糖震碎成粉改泡苦荞茶", status: "confirmed", approxSeconds: 26 }
        ]
      }
    });
    assert.equal(validCounter.draft.finalReview.reviewOutcome, "retained");
    assert.deepEqual(validCounter.draft.finalReview.creativeEdits, []);
    assert.match(validCounter.draft.storyText, /只要我把盖子撬松半毫米，就不算拆锁对不对/u);
  } finally {
    library.db?.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("回放 2026-12-23 刷题同质化与跨系列串角样本：甜点藏匿饱和熔断、跨系列已出稿防换皮、40条防重名、跨系列残留固定角色剥离与合法反例核验", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "director-v7-anti-homogenization-"));
  const library = seedStarRailLibrary(tmpDir);
  try {
    // 在另一系列「原神」登记角色「哥伦比娅」并写入一条已出稿机制
    await library.save({
      series: "原神",
      kind: "character",
      subject: "哥伦比娅",
      facet: "性格与家庭定位",
      detail: "月之少女，说话极简短句，别名小鸽子。",
      aliases: ["小鸽子"],
      overwrite: true
    });
    library.recordTopicHistory(
      "原神",
      [
        {
          title: "哥伦比娅：砸碎就不是一个了",
          tagline: "立下家规限定每天只准吃一块点心，结果按字面意思把整盘未烤生面团揉成脸盆大的一整块求烤熟"
        }
      ],
      { source: "draft" }
    );

    // 在「星铁」填充 20 条历史，使第 19 条落在旧 16 条窗口之外（40 条窗口之内），且最近连续出现 2 条偷吃藏甜点选题
    const olderTopics = [];
    for (let i = 20; i >= 3; i -= 1) {
      olderTopics.push({
        title: i === 19 ? "卡芙卡：宝贝，数到三自己出来" : `刃：第${i}号日常巡查记录`,
        tagline: `星铁早期第${i}集非零食日常测试记录`
      });
    }
    library.recordTopicHistory("星铁", olderTopics, { source: "topic" });
    library.recordTopicHistory(
      "星铁",
      [
        {
          title: "银狼：点刀哥，你把星宝塞哪了？",
          tagline: "银狼为了独占限量抹茶瑞士卷，双手背在身后偷藏蛋糕盒想支开换床单的刃"
        },
        {
          title: "星：窗帘后面只有猫！",
          tagline: "星晚饭后偷拿草莓冰棍躲进窗帘后防抓包，怕妈妈没收周末甜点"
        }
      ],
      { source: "topic" }
    );

    // 1) 合法反例核验：
    //    - 显式跨系列联动（direction 点名「哥伦比娅」）时保留固定角色；
    //    - 全新未在其他系列建卡的客串角色（「螺丝咕姆」）时保留固定角色；
    //    - 无点名残留另一系列角色（「哥伦比娅」）时唯一判定为输入框跨系列残留并剥离。
    const crossoverBundle = buildDirectorV7LibraryBundle({
      library,
      series: "星铁",
      creatorContext: { fixedCharacter: "哥伦比娅" },
      authorizedText: "让哥伦比娅来星铁家里串门"
    });
    assert.equal(crossoverBundle.ignoredCrossSeriesFixedCharacter, "");
    assert.ok(crossoverBundle.characterNames.includes("哥伦比娅"));

    const guestBundle = buildDirectorV7LibraryBundle({
      library,
      series: "星铁",
      creatorContext: { fixedCharacter: "螺丝咕姆" },
      authorizedText: ""
    });
    assert.equal(guestBundle.ignoredCrossSeriesFixedCharacter, "");
    assert.ok(guestBundle.characterNames.includes("螺丝咕姆"));

    const staleBundle = buildDirectorV7LibraryBundle({
      library,
      series: "星铁",
      creatorContext: { fixedCharacter: "哥伦比娅" },
      authorizedText: ""
    });
    assert.equal(staleBundle.ignoredCrossSeriesFixedCharacter, "哥伦比娅");
    assert.ok(!staleBundle.characterNames.includes("哥伦比娅"));

    // 2) 合法反例：即便近期甜点母题饱和，只要作者在 direction 显式要求写偷吃蛋糕，立即豁免熔断
    const authorFoodTopicIssues = lintDirectorV7TopicCandidate(
      {
        title: "星：蛋糕自己跳进盘子里的",
        tagline: "星半夜偷吃草莓蛋糕被银狼撞见"
      },
      {
        recentTopics: staleBundle.recentTopics,
        libraryBundle: staleBundle,
        creatorContext: { fixedCharacter: "" },
        direction: "专门写一集星半夜偷吃草莓蛋糕的戏"
      }
    );
    assert.deepEqual(authorFoodTopicIssues, []);

    // 3) 从 WorkflowService.createDirectorPlanTopics 实际入口回放 2026-12-23 原始失败样本：
    //    - 第 1 轮返回「甜点藏匿饱和旧套路」+「跨系列原神换皮曲奇面团」+「第19条旧重名标题」，均被精准拦截；
    //    - 第 2 轮返回 1 条合规非零食新切口（鼠标压猫草砖）+ 1 条银狼违规说禁词「代码逻辑」OOC，仅收下第 1 条；
    //    - 第 3 轮（maxCalls=3）补齐第 2 条非零食假警报结构选题（游戏虫怪跨服除虫），零 502 崩溃且 cast 零哥伦比娅污染。
    let callIdx = 0;
    const capturedPrompts = [];
    const mockGemini = {
      config: { model: "gemini-4-carbon" },
      async generateJson(opts) {
        callIdx += 1;
        capturedPrompts.push(opts.prompt);
        if (callIdx === 1) {
          return {
            blueprints: [
              {
                title: "星：妈妈说今天不准吃甜的",
                mechanism: "银狼拿私藏蜂蜜蛋糕卷哄星代收衣服，撞上卡芙卡禁甜令被没收甜点",
                openingHook: "星双手捂嘴拒绝银狼递来的蜂蜜蛋糕卷：「妈妈说今天不准吃甜的！」",
                fourBeats: [
                  "1. 起手／0-20秒：银狼拿偷藏的蛋糕卷引诱星干活",
                  "2. 升级／20-45秒：流萤帮星把蛋糕卷藏去桌底被猫吃光",
                  "3. 破防／45-68秒：卡芙卡推门询问空盘",
                  "4. 收网／68-85秒：星闭眼汇报小姨偷藏蛋糕"
                ],
                endingFreeze: "银狼冷汗僵立在餐桌边。"
              },
              {
                title: "卡芙卡：一天只准吃一块，记住了？",
                mechanism: "卡芙卡立下家规限定每天只准吃一块点心，结果星按字面意思把整盘未烤生面团揉成脸盆大的一整块求烤熟",
                openingHook: "厨房桌上摆着脸盆大的巨无霸生面团，星拍手欢呼：「只有一个！」",
                fourBeats: [
                  "1. 起手／0-20秒：星把整盘面团揉成一大块钻一天一块的空子",
                  "2. 升级／20-45秒：烤成硬壳咬不动又不肯敲碎",
                  "3. 破防／45-68秒：卡芙卡推门看见巨型硬饼",
                  "4. 收网／68-85秒：卡芙卡微笑准许吃完这块再开饭"
                ],
                endingFreeze: "星抵着硬饼欲哭无泪定格。"
              }
            ]
          };
        }
        if (callIdx === 2) {
          return {
            blueprints: [
              {
                title: "刃：压蒜挺顺手的，哪买的？",
                mechanism: "刃把银狼刚拆封的纯白无线游戏鼠标当成顺手捣槌拿去阳台压猫草砖，结尾猫爪拍左键刷空星琼无声打脸",
                openingHook: "阳台上刃握着闪彩光的纯白无线鼠标咔嚓压碎干猫草砖，星捧腮惊叹：「二舅，这个石头会亮耶！」",
                fourBeats: [
                  "1. 起手／0-20秒：银狼举空鼠标垫找限量鼠标，刃随手搁在芝麻酥肚皮旁答没见",
                  "2. 升级／20-45秒：银狼掏铅块猫肚底两次打滑摔坐，刃抱猫严肃点评太滑不好使力",
                  "3. 假转机／45-68秒：流萤捧来玄关原装盒，银狼松气掀开却是被换进去的旧肥皂",
                  "4. 绝杀／68-85秒：芝麻酥翻身一爪拍在鼠标左键，书房大屏叮一声刷满999个木桶余额归零"
                ],
                endingFreeze: "大屏鲜红余额0与阳台上刃掂着发光鼠标同框，静音1.5秒后刃冷淡问：「哪买的？」切黑。"
              },
              {
                title: "银狼：取个快递而已，怕什么",
                mechanism: "银狼在玄关偷拆手办快递怕被发现",
                openingHook: "银狼蹲在玄关冲门内喊：「按我的代码逻辑这绝对不算乱买！」",
                fourBeats: [
                  "1. 起手／0-20秒：银狼按着快递箱嘴硬辩解",
                  "2. 升级／20-45秒：星跑来围观",
                  "3. 破防／45-68秒：箱子卡住拉不开",
                  "4. 收网／68-85秒：卡芙卡路过看了一眼"
                ],
                endingFreeze: "银狼按着纸箱冒冷汗定格。"
              }
            ]
          };
        }
        return {
          blueprints: [
            {
              title: "银狼：谁家抓蟑螂要派刺客啊？",
              mechanism: "银狼打联机虫怪口嗨喊刀哥除虫，星直球报信引刃提吸尘器硬管踹门除虫；假警报解除银狼刚立Flag真甲虫落屏顶遭隔门冷拒",
              openingHook: "电脑房门被踹开，刃单手如提长剑般拎着吸尘器硬管冷脸逼近：「除虫。」",
              fourBeats: [
                "1. 起手／0-20秒：星在刃腿后复读大虫子糊脸，流萤扒门框发白，银狼看清屏幕BOSS秒懂传岔",
                "2. 升级／20-45秒：刃扣住电竞椅挪桌底，连银狼带椅底芝麻酥一起端离地面半尺",
                "3. 假警报／45-68秒：刃看清屏幕像素虫冒汗放下椅子顺走猫关门，银狼翘腿对麦吹牛立Flag",
                "4. 绝杀／68-85秒：真黑甲虫啪嗒落显示器顶，银狼破音喊刀哥，门外刃冷淡回敬自己清游戏怪"
              ],
              endingFreeze: "门缝伸进白绷带黑猫爪按灭排插红灯，主机黑屏静音1.5秒切黑。"
            }
          ]
        };
      }
    };

    const workflow = new WorkflowService({
      clients: {
        Gemini: mockGemini,
        DirectorV7: new DirectorV7Client({ model: DIRECTOR_V7_HYBRID_MODEL, geminiCloudEnabled: true })
      },
      directorPlanLibrary: library,
      stageDefaults: {
        storyPlanner: { provider: DIRECTOR_V7_PROVIDER, model: DIRECTOR_V7_HYBRID_MODEL, maxCompletionTokens: 16384 }
      }
    });

    const res = await workflow.createDirectorPlanTopics({
      series: "星铁",
      count: 2,
      creatorContext: {
        fixedCharacter: "哥伦比娅",
        vertical: "二次元Q版轻喜剧"
      }
    });

    assert.equal(callIdx, 3, "Should survive 2 partial/full lint rejections via maxCalls=3 without throwing 502");
    assert.doesNotMatch(capturedPrompts[0], /固定主角「哥伦比娅」/u, "Cross-series leftover fixedCharacter must be stripped");
    assert.match(capturedPrompts[0], /近期「偷吃\/私藏甜食零嘴」母题饱和熔断锁/u);
    assert.match(capturedPrompts[0], /跨系列已出稿机制避重[\s\S]*哥伦比娅：砸碎就不是一个了/u);
    assert.match(capturedPrompts[0], /卡芙卡：宝贝，数到三自己出来/u, "40-title exclusion window must cover #19 history");
    assert.match(capturedPrompts[1], /DIRECTOR_V7_TOPIC_SNACK_CLUSTER_COOLDOWN/u);
    assert.match(capturedPrompts[1], /DIRECTOR_V7_TOPIC_MECHANISM_CLONE/u);
    assert.deepEqual(
      res.topics.map((t) => t.title),
      ["刃：压蒜挺顺手的，哪买的？", "银狼：谁家抓蟑螂要派刺客啊？"]
    );
    for (const topic of res.topics) {
      assert.ok(!topic.cast.includes("哥伦比娅"), `Expected zero cross-series cast leak in ${topic.cast}`);
    }
  } finally {
    library.db?.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
