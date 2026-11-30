import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { WorkflowService } from "../src/workflow.js";
import { InputError, OutputContractError } from "../src/validation.js";
import { MODEL_OUTPUT_LOG_SCOPES } from "../src/full-model-output-log.js";
import { GEMINI_4_STAGE_DEFAULTS } from "../public/gemini-models.js";
import { createDirectorPlanController } from "../public/director-plan-controller.js";
import { createEmptyDirectorPlanState } from "../public/director-plan-state.js";
import {
  STORY_PLANNER_STAGE,
  ensureDirectorPlanDraftContract,
  ensureDirectorPlanTurnContract
} from "../src/director-plan.js";
import {
  DIRECTOR_PLAN_DRAFT_MARKER,
  DIRECTOR_PLAN_SYSTEM_PROMPT,
  DIRECTOR_PLAN_TURN_MARKER
} from "../src/director-plan-prompts.js";
import {
  directorPlanDraftModelSchema,
  directorPlanTurnModelSchema
} from "../src/contracts/director-plan-model-schema.js";
import {
  directorPlanDraftStrictSchema,
  directorPlanTurnStrictSchema
} from "../src/contracts/contract-validator.js";

const creatorContext = Object.freeze({
  fixedCharacter: "阿岚，社区修理师",
  vertical: "治愈系日常",
  constraints: "60秒内，不要复杂手工活",
  characterArtStyle: "二维日系动画",
  aspectRatio: "16:9",
  targetDurationSeconds: 60
});

function liveWorkflow(answers, { provider = "MiMo", model = "mimo-v2.6-pro", thinkingLevel } = {}) {
  const requests = [];
  const client = {
    requestCompletion: async (request) => {
      requests.push(request);
      const next = answers.shift();
      if (typeof next === "function") return next(request);
      return { content: typeof next === "string" ? next : JSON.stringify(next), finishReason: "stop", usage: { promptTokens: 10, completionTokens: 20, totalTokens: 30 } };
    }
  };
  const workflow = new WorkflowService({
    clients: { [provider]: client },
    stageDefaults: {
      storyPlanner: { provider, model, maxCompletionTokens: 32768, ...(thinkingLevel ? { thinkingLevel } : {}) }
    }
  });
  return { workflow, requests };
}

function validTurnAnswer(overrides = {}) {
  return {
    reply: "收到！已记住你的起点，接着定两个关键分叉：",
    planPatch: {
      addConfirmed: [{ topic: "起点", statement: "阿岚在雨夜修坏掉的门灯" }],
      updateConfirmed: [],
      removeConfirmed: [],
      addDelegated: [],
      setWorkingTitle: "雨夜门灯",
      setNarrativeMode: "dramatic",
      setPremise: "阿岚顶着雨修好门灯照亮回家的路",
      setOpeningPremises: ["雨夜里楼道口门灯坏了"],
      setLockedDialogue: [],
      setOpenTopics: ["核心阻力"],
      setBeatPreview: [
        { order: 1, label: "发现坏灯", summary: "阿岚发现门灯灭了", status: "confirmed", approxSeconds: 15 },
        { order: 2, label: "核心阻力", summary: "待定", status: "open", approxSeconds: 45 }
      ]
    },
    questions: [
      {
        id: "Q1",
        header: "核心阻力",
        question: "修灯时遇到什么意外状况？",
        allowDelegate: true,
        options: [
          { id: "A", label: "小猫踩翻工具箱", reason: "动作直观带喜感", recommended: true },
          { id: "B", label: "大风吹灭手电", reason: "环境压力直接", recommended: false }
        ]
      }
    ],
    readiness: {
      status: "gathering",
      summary: "还差核心阻力。",
      missingTopics: ["核心阻力"]
    },
    ...overrides
  };
}

test("故事规划：仅发送附件也能重试，后续可区分新增素材并单独停用", async () => {
  const controller = createDirectorPlanController();
  const image = { ...controller.allocateMediaSlot("image"), kind: "image", name: "角色.png", dataUrl: "data:image/png;base64,AQ==" };
  controller.stageMedia(image);
  const first = controller.beginTurn({}, creatorContext);
  assert.equal(first.userInput.freeText, "");
  assert.deepEqual(first.userInput.attachmentIds, [image.id]);
  controller.failTurn(new Error("连接失败"));
  assert.deepEqual(controller.stagedMedia, [image]);

  const { workflow, requests } = liveWorkflow([validTurnAnswer(), validTurnAnswer()], { provider: "Gemini", model: GEMINI_4_STAGE_DEFAULTS.storyPlanner.model });
  const retry = controller.beginTurn({}, creatorContext);
  const { planTurn } = await workflow.createDirectorPlanTurn(retry);
  assert.equal(requests[0].frames[0].dataUrl, image.dataUrl);
  controller.finishTurn({ planTurn });
  assert.equal(controller.stagedMedia.length, 0);
  const video = { ...controller.allocateMediaSlot("video"), kind: "video", name: "动作.mp4", durationSeconds: 1,
    videoDataUrl: "data:video/mp4;base64,Ag==", frames: [{ timestamp: 0.5, dataUrl: "data:image/jpeg;base64,Aw==" }] };
  controller.stageMedia(video);
  const mixed = controller.beginTurn({ freeText: "这段视频只参考动作。", useActiveAnswers: false }, creatorContext);
  assert.deepEqual(mixed.userInput.attachmentIds, [video.id]);
  await assert.rejects(workflow.createDirectorPlanTurn({ ...mixed, userInput: { ...mixed.userInput, attachmentIds: ["不存在"] } }), /附件编号/u);
  const second = await workflow.createDirectorPlanTurn(mixed);
  assert.deepEqual(requests[1].frames.map(frame => frame.dataUrl), [image.dataUrl, video.videoDataUrl]);
  assert.match(requests[1].prompt, /视频 1 · 本条消息新增/u);
  assert.doesNotMatch(requests[1].prompt, /图 1 · 本条消息新增/u);
  controller.finishTurn(second);
  assert.ok(controller.removeMediaAsset(image.id));
  assert.deepEqual(controller.beginDraft({}, creatorContext).media.map(item => item.id), [video.id]);
  controller.reset();
  assert.equal(controller.mediaAssets.length + controller.stagedMedia.length, 0);
});

test("模型侧 Schema 从严格 Schema 派生且只用 MiMo 实测过关键字", () => {
  for (const [schema, strictFn] of [
    [directorPlanTurnModelSchema(), directorPlanTurnStrictSchema],
    [directorPlanDraftModelSchema(), directorPlanDraftStrictSchema]
  ]) {
    const keywords = new Set();
    const walk = (node) => {
      if (!node || typeof node !== "object" || Array.isArray(node)) return;
      for (const [key, value] of Object.entries(node)) {
        if (key !== "properties") keywords.add(key);
        if (key === "properties") Object.values(value).forEach(walk);
        else walk(value);
      }
    };
    walk(schema);
    for (const kw of keywords) {
      assert.ok(["type", "properties", "required", "additionalProperties", "items", "minItems", "maxItems", "enum", "minimum", "maximum", "minLength"].includes(kw), kw);
    }
    const mutated = strictFn();
    mutated.properties.reply = { type: "string", pattern: "^[a-z]+$" };
    if (strictFn === directorPlanTurnStrictSchema) {
      assert.throws(() => directorPlanTurnModelSchema(mutated), /pattern/u);
    }
  }
});

test("演示模式：两轮渐进对话与成稿生成走同一套校验，调用次数为 0", async () => {
  const workflow = new WorkflowService({ clients: {}, stageDefaults: {} });
  const r1 = await workflow.createDirectorPlanTurn({
    creatorContext,
    planState: createEmptyDirectorPlanState(),
    history: [],
    userInput: { freeText: "雨夜楼道门灯坏了" }
  });
  assert.equal(r1.metadata.storyPlanner.providerCalls, 0);
  assert.equal(r1.planTurn.questions.length, 2);
  assert.equal(r1.planTurn.planState.confirmed.length, 1);

  const r2 = await workflow.createDirectorPlanTurn({
    creatorContext,
    planState: r1.planTurn.planState,
    history: [{ role: "user", text: "雨夜楼道门灯坏了" }],
    userInput: {
      answers: [
        { questionId: "Q1", header: "核心阻力", question: "卡在哪", choiceType: "option", selectedOptionId: "A", selectedLabel: "猫躲进花坛" },
        { questionId: "Q2", header: "结尾落点", question: "怎么收尾", choiceType: "delegate" }
      ]
    }
  });
  assert.equal(r2.planTurn.questions.length, 0);
  assert.equal(r2.planTurn.readiness.status, "ready_for_draft");
  assert.equal(r2.planTurn.planState.delegated.length, 1);

  const draftRes = await workflow.createDirectorPlanDraft({
    creatorContext,
    planState: { ...r2.planTurn.planState, lockedDialogue: ["别怕，灯马上亮。"] },
    draftFormat: "sceneScript"
  });
  assert.equal(draftRes.metadata.storyPlanner.providerCalls, 0);
  assert.match(draftRes.draft.storyText, /阿岚/u);
  assert.match(draftRes.draft.storyText, /别怕，灯马上亮/u);
});

test("多轮防篡改与成稿护栏：纯选项擅自改旧决定会带诊断重试一次；成稿缺主角名或超 5000 字也会重试", async () => {
  const { workflow: turnWf, requests: turnReqs } = liveWorkflow([
    validTurnAnswer({
      planPatch: {
        ...validTurnAnswer().planPatch,
        addConfirmed: [],
        updateConfirmed: [{ id: "D1", topic: "起点", statement: "偷偷改成晴天", reasonFromAuthor: "自作主张" }]
      }
    }),
    validTurnAnswer({
      planPatch: {
        ...validTurnAnswer().planPatch,
        addConfirmed: [{ topic: "核心阻力", statement: "小猫踩翻工具箱" }]
      },
      questions: [],
      readiness: { status: "ready_for_draft", summary: "可写成稿", missingTopics: [] }
    })
  ]);
  const baseState = {
    ...createEmptyDirectorPlanState(),
    premise: "雨夜修门灯",
    confirmed: [{ id: "D1", topic: "起点", statement: "暴雨夜修灯" }]
  };
  const turnRes = await turnWf.createDirectorPlanTurn({
    creatorContext,
    planState: baseState,
    userInput: {
      answers: [{ questionId: "Q1", header: "核心阻力", question: "卡在哪", choiceType: "option", selectedOptionId: "A", selectedLabel: "小猫踩翻工具箱" }]
    }
  });
  assert.equal(turnReqs.length, 2);
  assert.match(turnReqs[1].prompt, /STORY_PLANNER_UNSOLICITED_MUTATION/u);
  assert.equal(turnRes.planTurn.planState.confirmed[0].statement, "暴雨夜修灯");

  const { workflow: draftWf, requests: draftReqs } = liveWorkflow([
    {
      title: "缺主角的稿子",
      storyText: "路人甲修好了门灯，说：「别怕，灯马上亮。」",
      estimatedSeconds: 45,
      suggestedFixedCharacter: "",
      suggestedVertical: "",
      dialogueLines: [{ speaker: "路人甲", line: "别怕，灯马上亮。" }],
      aiFilledDetails: [],
      notes: []
    },
    {
      title: "雨夜门灯",
      storyText: "阿岚修好了门灯，轻声说：「别怕，灯马上亮。」",
      estimatedSeconds: 50,
      suggestedFixedCharacter: "",
      suggestedVertical: "",
      dialogueLines: [{ speaker: "阿岚", line: "别怕，灯马上亮。" }],
      aiFilledDetails: ["补了工具箱细节"],
      notes: ["已保留锁定台词"]
    }
  ]);
  const draftRes = await draftWf.createDirectorPlanDraft({
    creatorContext,
    planState: { ...baseState, lockedDialogue: ["别怕，灯马上亮。"] }
  });
  assert.equal(draftReqs.length, 2);
  assert.match(draftReqs[1].prompt, /DIRECTOR_PLAN_PROTAGONIST_MISSING/u);
  assert.match(draftRes.draft.storyText, /阿岚/u);

  // 右侧未填固定角色和赛道时，成稿必须提炼 suggestedFixedCharacter 与 suggestedVertical，缺失就带诊断重试；默认按事件自然定长不限制 60 秒。
  const emptyUniverse = { ...creatorContext, fixedCharacter: "", vertical: "", targetDurationSeconds: null };
  const { workflow: autoFillWf, requests: autoFillReqs } = liveWorkflow([
    {
      title: "漏补全设定",
      storyText: "刃在沙发上闭眼休息。",
      estimatedSeconds: 36,
      suggestedFixedCharacter: "",
      suggestedVertical: "",
      dialogueLines: [],
      aiFilledDetails: [],
      notes: []
    },
    {
      title: "基地吸猫日常",
      storyText: "刃在沙发上闭眼休息，小猫芝麻酥贴上他的手臂。",
      estimatedSeconds: 42,
      suggestedFixedCharacter: "刃，冷酷寡言的星核猎手，身着黑衣长发",
      suggestedVertical: "二次元角色日常反差动画",
      dialogueLines: [],
      aiFilledDetails: ["补了沙发休息场景"],
      notes: ["按事件自然定长 42 秒"]
    }
  ]);
  const autoFillRes = await autoFillWf.createDirectorPlanDraft({
    creatorContext: emptyUniverse,
    planState: { ...baseState, lockedDialogue: [] }
  });
  assert.equal(autoFillReqs.length, 2);
  assert.match(autoFillReqs[0].prompt, /按剧情事件自然决定/u);
  assert.match(autoFillReqs[1].prompt, /DIRECTOR_PLAN_SUGGESTED_CHARACTER_MISSING/u);
  assert.match(autoFillReqs[1].prompt, /DIRECTOR_PLAN_SUGGESTED_VERTICAL_MISSING/u);
  assert.match(autoFillRes.draft.suggestedFixedCharacter, /^刃，/u);
  assert.equal(autoFillRes.draft.suggestedVertical, "二次元角色日常反差动画");

  // 成稿超 5000 字与缺锁定台词都被拦下
  assert.throws(() => ensureDirectorPlanDraftContract({
    title: "太长",
    storyText: "阿岚".repeat(2600),
    estimatedSeconds: 60,
    suggestedFixedCharacter: "",
    suggestedVertical: "",
    dialogueLines: [],
    aiFilledDetails: [],
    notes: []
  }, { creatorContext, planState: baseState }), OutputContractError);

  assert.throws(() => ensureDirectorPlanDraftContract({
    title: "漏台词",
    storyText: "阿岚修好了门灯，转身离开。",
    estimatedSeconds: 60,
    suggestedFixedCharacter: "",
    suggestedVertical: "",
    dialogueLines: [],
    aiFilledDetails: [],
    notes: []
  }, { creatorContext, planState: { ...baseState, lockedDialogue: ["一定要保留这句"] } }), (error) => (
    error instanceof OutputContractError && error.details[0].code === "DIRECTOR_PLAN_LOCKED_DIALOGUE_MISSING"
  ));
});

test("审核拦截不重试；Gemini 4 storyPlanner 阶段配置可正常透传 thinkingLevel", async () => {
  const { workflow: filteredWf, requests: filteredReqs } = liveWorkflow([
    () => ({ content: "high risk", finishReason: "content_filter", usage: null }),
    validTurnAnswer()
  ]);
  await assert.rejects(() => filteredWf.createDirectorPlanTurn({
    creatorContext,
    planState: createEmptyDirectorPlanState(),
    userInput: { freeText: "开始构思" }
  }), (error) => error.code === "MODEL_CONTENT_FILTERED");
  assert.equal(filteredReqs.length, 1);

  const { workflow: geminiWf, requests: geminiReqs } = liveWorkflow([validTurnAnswer()], {
    provider: "Gemini",
    model: GEMINI_4_STAGE_DEFAULTS.storyPlanner.model,
    thinkingLevel: GEMINI_4_STAGE_DEFAULTS.storyPlanner.thinkingLevel
  });
  await geminiWf.createDirectorPlanTurn({
    creatorContext,
    planState: createEmptyDirectorPlanState(),
    userInput: { freeText: "帮我构思一个治愈故事" }
  });
  assert.equal(geminiReqs[0].thinkingLevel, "medium");
  assert.equal(geminiReqs[0].systemPrompt, DIRECTOR_PLAN_SYSTEM_PROMPT);
});

test("源码登记与实时 HTTP：/api/director-agent/plan/turn 与 /draft 真实跑通并拦截非法输入", async () => {
  assert.equal(MODEL_OUTPUT_LOG_SCOPES.STORY_PLANNER, STORY_PLANNER_STAGE);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mimo-director-plan-http-"));
  const requests = [];
  const provider = http.createServer(async (req, res) => {
    if (req.method === "GET") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "qwen3.7-max" }] }));
      return;
    }
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    requests.push(body);
    const userPrompt = body.messages.find((row) => row.role === "user")?.content || "";
    let payload;
    if (userPrompt.includes(DIRECTOR_PLAN_TURN_MARKER)) {
      payload = validTurnAnswer({ questions: [], readiness: { status: "ready_for_draft", summary: "已就绪", missingTopics: [] } });
    } else if (userPrompt.includes(DIRECTOR_PLAN_DRAFT_MARKER)) {
      payload = {
        title: "雨夜门灯",
        storyText: "**1　外　社区楼道口　雨夜　（0–18 秒）**\n\n阿岚撑着伞蹲下打开工具箱，修好坏掉的门灯。\n\n> 阿岚：亮了！",
        estimatedSeconds: 50,
        suggestedFixedCharacter: "",
        suggestedVertical: "",
        dialogueLines: [{ speaker: "阿岚", line: "亮了！" }],
        aiFilledDetails: ["补了社区楼道口场景"],
        notes: ["HTTP 协议测试成稿"]
      };
    } else {
      res.writeHead(400);
      res.end(JSON.stringify({ error: { message: "Unexpected prompt" } }));
      return;
    }
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: JSON.stringify(payload) }, finish_reason: "stop" }], usage: { prompt_tokens: 12, completion_tokens: 18, total_tokens: 30 } })}\n\ndata: [DONE]\n\n`);
  });
  const providerPort = await new Promise((resolve) => provider.listen(0, "127.0.0.1", () => resolve(provider.address().port)));
  const reservation = http.createServer();
  const port = await new Promise((resolve) => reservation.listen(0, "127.0.0.1", () => resolve(reservation.address().port)));
  await new Promise((resolve) => reservation.close(resolve));

  const wfTmp = new WorkflowService();
  const child = spawn(process.execPath, ["--use-env-proxy", "server.js"], {
    cwd: path.resolve(import.meta.dirname, ".."),
    env: {
      ...process.env,
      PORT: String(port),
      QWEN_BASE_URL: `http://127.0.0.1:${providerPort}/v1`,
      QWEN_API_KEY: "fixture-key",
      MIMO_BASE_URL: "", DEFAULT_LLM_PROVIDER: "", DEFAULT_IMAGE_PROVIDER: "", DEFAULT_SHOT_VIDEO_PROVIDER: "",
      DEEPSEEK_API_KEY: "", CLAUDE_API_KEY: "", GEMINI_API_KEY: "", GEMINI_IMAGE_API_KEY: "",
      JIMENG_API_KEY: "", MINIMAX_API_KEY: "", SEEDANCE_API_KEY: "", KLING_API_KEY: "",
      WORKFLOW_PRODUCTION_STATE_DIR: path.join(root, "state"),
      WORKFLOW_GROUNDING_KEY: wfTmp.groundingKey.toString("hex"),
      WORKFLOW_CHARACTER_BOUNDARY_KEY: wfTmp.characterBoundaryKey.toString("hex"),
      STAGE_MODEL_OUTPUT_LOG_DIR: path.join(root, "logs/stages")
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let logs = "";
  child.stdout.on("data", (d) => { logs += d; });
  child.stderr.on("data", (d) => { logs += d; });
  const base = `http://127.0.0.1:${port}`;
  try {
    for (let i = 0; i < 100; i += 1) {
      if (child.exitCode !== null) throw new Error(logs);
      try { if ((await fetch(base)).ok) break; } catch {}
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const post = async (route, body) => {
      const r = await fetch(base + route, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      return { status: r.status, json: await r.json() };
    };
    const turnOk = await post("/api/director-agent/plan/turn", {
      creatorContext,
      planState: createEmptyDirectorPlanState(),
      history: [],
      userInput: { freeText: "雨夜修灯" }
    });
    assert.equal(turnOk.status, 200, JSON.stringify(turnOk.json));
    assert.equal(turnOk.json.result.planTurn.planState.workingTitle, "雨夜门灯");
    assert.equal(turnOk.json.usage.calls, 1);

    const draftOk = await post("/api/director-agent/plan/draft", {
      creatorContext,
      planState: turnOk.json.result.planTurn.planState,
      draftFormat: "sceneScript"
    });
    assert.equal(draftOk.status, 200, JSON.stringify(draftOk.json));
    assert.equal(draftOk.json.result.draft.title, "雨夜门灯");
    assert.equal(draftOk.json.usage.calls, 1);

    const bad = await post("/api/director-agent/plan/turn", {
      creatorContext,
      planState: createEmptyDirectorPlanState(),
      userInput: { freeText: "   " }
    });
    assert.equal(bad.status, 400);
    assert.equal(requests.length, 2, "不合法输入在调用模型前被拦下");
  } finally {
    child.kill("SIGTERM");
    await new Promise((resolve) => child.once("exit", resolve));
    provider.closeAllConnections();
    await new Promise((resolve) => provider.close(resolve));
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("边界：ensureDirectorPlanTurnContract 拒绝重复题号或多项推荐", () => {
  assert.throws(() => ensureDirectorPlanTurnContract(validTurnAnswer({
    questions: [
      {
        id: "Q1",
        header: "阻碍",
        question: "卡在哪？",
        allowDelegate: true,
        options: [
          { id: "A", label: "选项一", reason: "理由一", recommended: true },
          { id: "B", label: "选项二", reason: "理由二", recommended: true }
        ]
      }
    ]
  }), { planState: createEmptyDirectorPlanState() }), (error) => (
    error instanceof OutputContractError && error.details[0].code === "DIRECTOR_PLAN_MULTIPLE_RECOMMENDED"
  ));
});
