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
  lintDirectorV7Script,
  lintDirectorV7TopicCandidate,
  parseDirectorV7Screenplay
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
      enableTopicReview: false,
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
      enableTopicReview: false,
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
    assert.match(turnCall.systemPrompt, /至少 4 名角色/u);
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
