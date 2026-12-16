import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createDirectorPlanVideoSession, directorPlanRequestOptions, prepareDirectorPlanMediaFile } from "../public/director-plan-media.js";
import { DirectorPlanGeminiSessions } from "../src/director-plan-gemini-session.js";
import { libraryInstructions } from "../src/director-plan-library.js";
import { memeInstructions } from "../src/director-plan-memes.js";
import { withDirectorPlanUpload } from "../src/director-plan-upload.js";
import { WorkflowService } from "../src/workflow.js";
import { InputError, OutputContractError } from "../src/validation.js";
import { MODEL_OUTPUT_LOG_SCOPES } from "../src/full-model-output-log.js";
import { GEMINI_4_STAGE_DEFAULTS } from "../public/gemini-models.js";
import { createDirectorPlanController } from "../public/director-plan-controller.js";
import { createEmptyDirectorPlanState } from "../public/director-plan-state.js";
import {
  DIRECTOR_PLAN_DRAFT_AUDIT_DIMENSIONS,
  STORY_PLANNER_STAGE,
  ensureDirectorPlanDraftContract,
  ensureDirectorPlanDraftPolishContract,
  ensureDirectorPlanTopicsContract,
  ensureDirectorPlanTurnContract
} from "../src/director-plan.js";
import { BUILTIN_STYLE_BIBLE_PRESETS } from "../src/director-plan-style-bibles.js";
import {
  DIRECTOR_PLAN_DRAFT_MARKER,
  DIRECTOR_PLAN_DRAFT_POLISH_MARKER,
  DIRECTOR_PLAN_DRAFT_POLISH_SYSTEM_PROMPT,
  DIRECTOR_PLAN_SYSTEM_PROMPT,
  DIRECTOR_PLAN_TOPICS_SYSTEM_PROMPT,
  DIRECTOR_PLAN_TURN_MARKER,
  directorPlanDraftPolishPrompt,
  directorPlanDraftPrompt,
  directorPlanTopicsPrompt,
  directorPlanTurnPrompt
} from "../src/director-plan-prompts.js";
import {
  directorPlanDraftModelSchema,
  directorPlanDraftPolishModelSchema,
  directorPlanTopicsModelSchema,
  directorPlanTurnModelSchema
} from "../src/contracts/director-plan-model-schema.js";
import {
  directorPlanDraftPolishStrictSchema,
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
  return { workflow, requests, client };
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

test("故事规划原视频：超过 8 MiB 的文件与第二个视频按原字节传递，对话与成稿沿用文件", async (t) => {
  const draft = { title: "雨夜门灯", storyText: "阿岚修好了门灯。", estimatedSeconds: 60,
    suggestedFixedCharacter: "", suggestedVertical: "", dialogueLines: [], aiFilledDetails: [], notes: [] };
  const { workflow, requests, client } = liveWorkflow([validTurnAnswer(), validTurnAnswer(), draft], {
    provider: "Gemini", model: GEMINI_4_STAGE_DEFAULTS.storyPlanner.model
  });
  const first = Buffer.alloc(8 * 1024 * 1024 + 1, 73);
  const second = Buffer.from("second video");
  const temporaryPaths = [];
  client.withUploadedFile = async (spec, action) => {
    temporaryPaths.push(spec.filePath);
    assert.deepEqual(await fs.readFile(spec.filePath), spec.displayName === "first.mp4" ? first : second);
    return action({ uri: `https://generativelanguage.googleapis.com/v1beta/files/${spec.displayName}`, mimeType: spec.mimeType });
  };
  const server = http.createServer(async (req, res) => {
    try {
      const data = await withDirectorPlanUpload(req, (body, files) => req.url === "/draft"
        ? workflow.createDirectorPlanDraft(body, files) : workflow.createDirectorPlanTurn(body, files));
      res.end(JSON.stringify(data));
    } catch (error) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: error.message }));
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}`;
  const controller = createDirectorPlanController();
  for (const [name, bytes] of [["first.mp4", first], ["second.mp4", second]]) {
    controller.stageMedia(await prepareDirectorPlanMediaFile(new File([bytes], name, { type: "video/mp4" }),
      controller.allocateMediaSlot("video"), "Gemini"));
  }
  const image = { ...controller.allocateMediaSlot("image"), kind: "image", dataUrl: "data:image/png;base64,AQ==" };
  controller.stageMedia(image);
  const send = async (route, payload) => {
    const options = await directorPlanRequestOptions(payload, "Gemini", id => controller.findMediaById(id));
    const response = await fetch(url + route, { method: "POST", ...options });
    const data = await response.json();
    assert.equal(response.status, 200, data.error);
    return data;
  };
  const initial = controller.beginTurn({}, creatorContext);
  await assert.rejects(workflow.createDirectorPlanTurn(initial), /抽样画面|原视频/u);
  const malformed = await directorPlanRequestOptions(initial, "Gemini", id => controller.findMediaById(id));
  malformed.body.delete("vid-2");
  const missingFile = await fetch(url + "/turn", { method: "POST", ...malformed });
  assert.equal(missingFile.status, 400);
  assert.match(await missingFile.text(), /清单不一致/u);
  controller.finishTurn(await send("/turn", initial));
  controller.finishTurn(await send("/turn", controller.beginTurn({ freeText: "继续参考动作" }, creatorContext)));
  await send("/draft", controller.beginDraft({}, creatorContext));
  assert.equal(requests.length, 3);
  for (const request of requests) {
    assert.deepEqual(request.frames.map(part => part.fileUri || part.dataUrl), [
      "https://generativelanguage.googleapis.com/v1beta/files/first.mp4",
      "https://generativelanguage.googleapis.com/v1beta/files/second.mp4", image.dataUrl
    ]);
    assert.match(request.prompt, /原视频，可结合画面与原有音轨/u);
  }
  for (const filePath of temporaryPaths) await assert.rejects(fs.stat(filePath), { code: "ENOENT" });
});

test("模型侧 Schema 从严格 Schema 派生且只用 MiMo 实测过关键字", () => {
  for (const [schema, strictFn] of [
    [directorPlanTurnModelSchema(), directorPlanTurnStrictSchema],
    [directorPlanDraftModelSchema(), directorPlanDraftStrictSchema],
    [directorPlanDraftPolishModelSchema(), directorPlanDraftPolishStrictSchema]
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

  const { workflow: geminiWf, requests: geminiReqs } = liveWorkflow([
    validTurnAnswer(),
    {
      title: "治愈小事",
      storyText: "阿岚修好了门灯。",
      estimatedSeconds: 45,
      suggestedFixedCharacter: "",
      suggestedVertical: "",
      dialogueLines: [],
      aiFilledDetails: [],
      notes: []
    }
  ], {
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
  await geminiWf.createDirectorPlanDraft({
    creatorContext,
    planState: { ...createEmptyDirectorPlanState(), premise: "阿岚修好门灯" }
  });
  assert.equal(geminiReqs[1].thinkingLevel, "medium");
});

test("源码登记与实时 HTTP：/api/director-agent/plan/turn 与 /draft 真实跑通并拦截非法输入", async t => {
  assert.equal(MODEL_OUTPUT_LOG_SCOPES.STORY_PLANNER, STORY_PLANNER_STAGE);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mimo-director-plan-http-"));
  const requests = [];
  let librarySuggestions = [];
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
    const content = body.messages.find(row => row.role === "user")?.content || "";
    const userPrompt = Array.isArray(content) ? content.filter(part => part.type === "text").map(part => part.text).join("\n") : content;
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
    const system = body.messages.find(row => row.role === "system")?.content || "";
    if (system.includes(libraryInstructions)) payload.librarySuggestions = librarySuggestions;
    if (userPrompt.includes("本集作者点名参考的系列梗（写作素材）")) payload.memeUses = [];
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
    const badThumbnail = await post("/api/director-agent/plan/turn", {
      creatorContext, userInput: { freeText: "参考视频" },
      media: [{ id: "vid", kind: "video", label: "视频 1", frames: [], videoDataUrl: "data:video/mp4;base64,AA==", thumbnailDataUrl: "bad" }]
    });
    assert.equal(badThumbnail.status, 400);
    assert.match(badThumbnail.json.error, /缩略图|thumbnailDataUrl/u);
    assert.equal(requests.length, 2, "不合法输入在调用模型前被拦下");
    const prefix = "/api/director-agent/plan/";
    const series = "柜台 / 雨夜";
    const call = async (route, body, status = 200) => {
      const result = await post(prefix + route, body);
      assert.equal(result.status, status, JSON.stringify(result.json));
      assert.equal(result.json.ok, status === 200);
      return result.json;
    };
    const get = async route => {
      const res = await fetch(base + prefix + route);
      assert.equal(res.status, 200);
      return res.json();
    };
    const joke = { series, kind: "meme", subject: "等灯亮", facet: "用梗", detail: "拍手迎灯",
      terms: ["值班"], meme: { origin: "作者提供", scene: "大家等着收工" } };
    const itemsRoute = "library/items?series=" + encodeURIComponent(series);
    await t.test("系列配置和管理 API 的 JSON、图片、冲突及使用统计", async () => {
      assert.deepEqual(await call("series", { name: series }), { ok: true, name: series });
      assert.deepEqual(await call("series/profile", { series, profile: creatorContext }), { ok: true, series, profile: creatorContext });
      await call("series/profile", { series, profile: { unexpected: 1 } }, 400);
      const config = await get("series");
      assert.ok(config.series.includes(series));
      assert.deepEqual(config.meta[series], { counts: { character: 0, setting: 0, meme: 0 }, profile: creatorContext });
      assert.equal((await call("series/profile", { series, profile: null })).profile, null);
      const record = { series, kind: "setting", subject: "楼道", facet: "照明", detail: "门口有灯", alwaysInclude: true };
      const { item } = await call("library/save", { ...record, dataUrl: "data:image/png;base64,AQ==", imageName: "灯.png" });
      assert.equal(item.imageUrl, prefix + "library/image/" + item.id + "?series=" + encodeURIComponent(series));
      assert.deepEqual((await call("library/save", record)).existing, item);
      const { item: edited } = await call("library/save", { ...record, expectedId: item.id, facet: "门灯" });
      await call("library/delete", { series, id: item.id }, 409);
      const { id } = await call("library/delete", { series, id: edited.id });
      assert.deepEqual(await get(itemsRoute), { ok: true, series, items: [] });
      assert.equal((await get(itemsRoute + "&includeArchived=1")).items.filter(r => r.deleted).length, 2);
      const { item: restored } = await call("library/restore", { series, id });
      assert.equal(restored.alwaysInclude, true);
      assert.deepEqual((await call("library/restore", { series, id: edited.id })).existing, restored);
      assert.deepEqual(Buffer.from(await (await fetch(base + item.imageUrl)).arrayBuffer()), Buffer.from([1]));
      const { item: originalMeme } = await call("library/save", joke);
      const picker = { ok: true, series, items: [restored] };
      assert.deepEqual(await get(itemsRoute + "&withImage=1"), picker);
      assert.deepEqual(await get(itemsRoute + "&includeArchived=1&withImage=1"), picker);
      assert.equal((await get(itemsRoute + "&withImage=0")).items.length, 2);
      assert.deepEqual(await call("library/meme-used", { series, episodeTitle: "上集", memeIds: [originalMeme.id, originalMeme.id] }), { ok: true, recorded: 1 });
      await call("library/meme-used", { series, episodeTitle: "错误", memeIds: [originalMeme.id, restored.id] }, 400);
      const { item: archived } = await call("library/save", { ...joke, expectedId: originalMeme.id, meme: { ...joke.meme, status: "archived" } });
      const all = (await get(itemsRoute + "&includeArchived=1")).items;
      assert.equal(all.find(row => row.id === archived.id).meme.lastEpisodeTitle, "上集");
      assert.equal(archived.meme.useCount, 1);
      assert.deepEqual((await get(itemsRoute)).items, [restored]);
      assert.deepEqual((await get("series")).meta[series], { counts: { character: 0, setting: 1, meme: 0 }, profile: null });
      assert.equal((await fetch(base + prefix + "library/items")).status, 400);
    });
    await t.test("turn 与 draft 拦截非法 libraryControl，点名已归档梗与禁用梗沿同一契约", async () => {
      const [archived] = (await get(itemsRoute + "&includeArchived=1")).items.filter(row => row.kind === "meme");
      const turn = { creatorContext, userInput: { freeText: "雨夜修灯" }, series };
      const draft = { creatorContext, planState: turnOk.json.result.planTurn.planState, series };
      const count = requests.length;
      for (const control of [null, [], { unknown: 1 }, { disableMemes: "true" }, { pinnedMemeIds: [1] },
        { pinnedMemeIds: [""] }, { pinnedMemeIds: "bad" }, { pinnedMemeIds: ["1", "2", "3", "4"] }]) {
        for (const [route, body] of [["turn", turn], ["draft", draft]]) {
          const failure = await call(route, { ...body, libraryControl: control }, 400);
          assert.equal(failure.code, "INPUT_INVALID");
        }
      }
      assert.equal(requests.length, count);
      for (const [route, body, key] of [["turn", turn, "planTurn"], ["draft", draft, "draft"]]) {
        const ask = async disableMemes => (await call(route, { ...body, libraryControl: { pinnedMemeIds: [archived.id], disableMemes } })).result[key];
        assert.equal((await ask(false)).memeCandidateCount, 1);
        const messages = requests.at(-1).messages;
        const prompt = messages.find(m => m.role === "user").content;
        assert.ok(prompt.includes('"pinned":true') && prompt.includes(joke.detail));
        assert.ok(prompt.includes("门口有灯"));
        assert.ok(!prompt.includes(libraryInstructions) && !prompt.includes(memeInstructions));
        if (route === "turn") {
          assert.ok(messages.find(m => m.role === "system").content.includes(DIRECTOR_PLAN_SYSTEM_PROMPT + libraryInstructions + memeInstructions));
          assert.ok(prompt.includes("作者附件编号"));
        }
        assert.equal((await ask(true)).memeCandidateCount, 0);
        const disabledMessages = requests.at(-1).messages;
        assert.ok(!disabledMessages.find(m => m.role === "user").content.includes(joke.detail));
        if (route === "turn") {
          assert.ok(!disabledMessages.find(m => m.role === "system").content.includes(memeInstructions));
        }
      }
    });
    await t.test("人物音色选择、版本播放与单段 Range，规划请求只读取人物文字", async () => {
      const series = "人物 / 音色", detail = "说话前先整理袖口";
      const record = { series, kind: "character", subject: "阿岚", facet: "默认", detail };
      const clip = Buffer.from("voice-sample");
      const audioDataUrl = "data:audio/mpeg;base64," + clip.toString("base64");
      const { item } = await call("library/save", { ...record, audioDataUrl, audioName: "样音.mp3", audioDurationSeconds: 3 });
      await call("library/save", { ...record, subject: "静默角色" });
      const picker = "library/items?series=" + encodeURIComponent(series);
      assert.deepEqual((await get(picker + "&withAudio=1")).items, [item]);
      assert.deepEqual((await get(picker + "&withAudio=1&withImage=1")).items, []);
      assert.equal((await get(picker + "&withAudio=true")).items.length, 2);
      assert.equal(item.audioUrl, prefix + "library/audio/" + item.id + "?series=" + encodeURIComponent(series));
      const url = base + item.audioUrl;
      for (const [range, status, contentRange, bytes] of [
        [undefined, 200, null, clip], ["bytes=2-5", 206, "bytes 2-5/12", clip.subarray(2, 6)],
        ["bytes=-3", 206, "bytes 9-11/12", clip.subarray(9)], ["bytes=10-", 206, "bytes 10-11/12", clip.subarray(10)],
        ["bytes=10-20", 206, "bytes 10-11/12", clip.subarray(10)],
        ...["bytes=12-", "bytes=5-2", "bytes=-0", "bytes=0-1,4-5", "invalid"].map(r => [r, 416, "bytes */12", Buffer.alloc(0)])
      ]) {
        const response = await fetch(url, { headers: range ? { Range: range } : {} });
        assert.equal(response.status, status, range);
        assert.equal(response.headers.get("content-range"), contentRange);
        assert.equal(response.headers.get("accept-ranges"), "bytes");
        assert.equal(response.headers.get("content-type"), "audio/mpeg");
        assert.equal(response.headers.get("content-length"), String(bytes.length));
        assert.equal(response.headers.get("cache-control"), "private, max-age=86400, immutable");
        assert.equal(response.headers.get("x-content-type-options"), "nosniff");
        assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
      }
      librarySuggestions = [];
      await call("turn", { series, creatorContext, userInput: { freeText: "阿岚出场了。" },
        modelOverrides: { storyPlanner: { provider: "Qwen", model: "qwen3-vl-plus" } } });
      const sent = JSON.stringify(requests.at(-1).messages);
      assert.ok(sent.includes(detail));
      assert.ok(!sent.includes(clip.toString("base64")) && !sent.includes("样音.mp3"));
      const { item: cleared } = await call("library/save", { ...record, expectedId: item.id, audioAction: "clear" });
      for (const missing of [url.replace(item.id, cleared.id), url.replace(item.id, "missing"), url.replace(/series=.*/u, "series=other")]) {
        const response = await fetch(missing);
        assert.equal(response.status, 404);
        assert.deepEqual(await response.json(), { ok: false, error: "未找到这版参考音色" });
      }
      assert.deepEqual(Buffer.from(await (await fetch(url)).arrayBuffer()), clip);
    });
    await t.test("通过 HTTP 确认视频梗后可从选图接口读取缩略图，模型只收到采样帧", async () => {
      const source = "视频里拍手迎灯可以作梗。";
      const video = { id: "vid", kind: "video", label: "视频 1", thumbnailDataUrl: "data:image/png;base64,Ag==",
        frames: [{ timestamp: 1, dataUrl: "data:image/jpeg;base64,AQ==" }] };
      librarySuggestions = [{ kind: "meme", subject: "拍手迎灯", facet: "用梗", detail: "灯一亮大家就拍手",
        origin: "作者演示", scene: "等灯亮", terms: ["拍手"], aliases: [], intent: "suggest", source, imageId: "", sourceRef: video.id }];
      const series = "视频出处";
      const { result } = await call("turn", { series, creatorContext, media: [video], userInput: { freeText: source },
        modelOverrides: { storyPlanner: { provider: "Qwen", model: "qwen3-vl-plus" } } });
      const [offer] = result.planTurn.libraryOffers;
      assert.equal(offer.thumbnailMediaId, video.id);
      const sent = requests.at(-1).messages.find(m => m.role === "user").content;
      assert.deepEqual(sent.filter(part => part.type === "image_url").map(part => part.image_url.url), [video.frames[0].dataUrl]);
      assert.ok(!JSON.stringify(requests.at(-1)).includes(video.thumbnailDataUrl));
      const picker = "library/items?withImage=1&series=" + encodeURIComponent(series);
      await call("library/accept", { ticket: offer.ticket, dataUrl: video.frames[0].dataUrl }, 400);
      assert.deepEqual((await get(picker)).items, []);
      await call("library/accept", { ticket: offer.ticket, dataUrl: video.thumbnailDataUrl });
      const [stored] = (await get(picker)).items;
      assert.equal(stored.imageName, video.label + " 缩略图");
      const image = await fetch(base + stored.imageUrl);
      assert.equal(image.status, 200);
      assert.deepEqual(Buffer.from(await image.arrayBuffer()), Buffer.from([2]));
    });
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

test("同一规划两轮对话与成稿共用云端原片；跨规划隔离，换模型重建缓存，释放与重新连接按附件生效", async () => {
  const { client, workflow, requests } = liveWorkflow([validTurnAnswer(), validTurnAnswer(),
    { title: "雨夜门灯", storyText: "阿岚修好门灯。", estimatedSeconds: 60, suggestedFixedCharacter: "",
      suggestedVertical: "", dialogueLines: [], aiFilledDetails: [], notes: [] }], { provider: "Gemini", model: "gemini-4-argon" });
  const file = { name: "files/one", uri: "https://generativelanguage.googleapis.com/v1beta/files/one", mimeType: "video/mp4" };
  let uploaded = 0, created = 0;
  const deleted = [];
  Object.assign(client, {
    async uploadFile() { uploaded++; return file; },
    async waitForFileActive(value) { return value; },
    async deleteFile(name) { deleted.push(name); },
    async createCachedContent() { return { name: "cachedContents/" + ++created }; },
    async deleteCachedContent(name) { deleted.push(name); }
  });
  const sessions = new DirectorPlanGeminiSessions(client);
  const controller = createDirectorPlanController();
  const asset = await prepareDirectorPlanMediaFile(new File(["original"], "clip.mp4", { type: "video/mp4" }),
    controller.allocateMediaSlot("video"), "Gemini");
  controller.stageMedia(asset);
  let browserUploads = 0, release;
  const browser = createDirectorPlanVideoSession(async (_url, options) => {
    const key = options.headers["x-director-plan-session"], ref = options.headers["x-director-plan-video"];
    if (options.method === "DELETE") {
      release = sessions.use(key, session => session.release(ref));
      await release;
    } else {
      browserUploads++;
      assert.equal(await options.body.get("vid-1").text(), "original");
      await sessions.use(key, session => session.upload(ref, {}));
    }
    return Response.json({ ok: true });
  });
  const sendOptions = body => directorPlanRequestOptions(body, "Gemini", id => controller.findMediaById(id), browser);
  const first = controller.beginTurn({ freeText: "雨夜" }, creatorContext);
  const [options, concurrent] = await Promise.all([sendOptions(first), sendOptions(first)]);
  assert.equal(options.body, concurrent.body);
  const id = browser.id, ref = JSON.parse(options.body).media[0].videoRef;
  async function send(opts, route) {
    assert.equal(opts.headers["content-type"], "application/json");
    return sessions.use(id, async session => {
      const { body, originals } = session.resolve(JSON.parse(opts.body));
      return workflow[route](body, originals, session);
    });
  }
  controller.finishTurn(await send(options, "createDirectorPlanTurn"));
  controller.finishTurn(await send(await sendOptions(controller.beginTurn({ freeText: "再看视频" }, creatorContext)), "createDirectorPlanTurn"));
  await send(await sendOptions(controller.beginDraft({}, creatorContext)), "createDirectorPlanDraft");
  assert.equal(requests.length, 3);
  assert.ok(requests.every(r => r.frames[0].fileUri === file.uri && !r.cachedContent));
  assert.equal(created, 0);
  assert.equal(uploaded, 1);
  assert.equal(browserUploads, 1);
  const unavailable = error => error.code === "STORY_PLANNER_VIDEO_REF_EXPIRED" && error.details.includes(ref);
  await assert.rejects(sessions.use(crypto.randomUUID(), session => session.resolve(JSON.parse(options.body))), unavailable);
  await sessions.use(id, async session => {
    const args = ["gemini-3.8-flash", DIRECTOR_PLAN_SYSTEM_PROMPT, requests[0].frames];
    assert.equal(await session.context(...args), "cachedContents/1");
    assert.equal(await session.context(...args), "cachedContents/1");
    session.cache.expires = Date.now();
    assert.equal(await session.context(...args), "cachedContents/2");
    await session.context("gemini-4-argon", DIRECTOR_PLAN_SYSTEM_PROMPT, requests[0].frames);
    client.createCachedContent = async () => { created++; throw Object.assign(new Error(), { status: 400, raw: "Cached content is too small" }); };
    assert.equal(await session.context(...args), "");
    assert.equal(await session.context(...args), "");
  });
  assert.equal(created, 3);
  assert.deepEqual(deleted, ["cachedContents/1", "cachedContents/2"]);
  await sessions.use(id, session => session.release(ref));
  await assert.rejects(sessions.use(id, session => session.resolve(JSON.parse(options.body))), unavailable);
  browser.forget([ref]);
  assert.equal((await sendOptions(first)).body, options.body);
  assert.equal(uploaded, 2);
  browser.reset();
  await release;
  assert.equal(sessions.sessions.size, 0);
  assert.deepEqual(deleted.slice(-2), [file.name, file.name]);
});

test("AI 批量出选题：模型 Schema 兼容、去重重试、演示模式、圣经 HTTP 持久化与实时 /topics 路由", async (t) => {
  assert.doesNotMatch(DIRECTOR_PLAN_TOPICS_SYSTEM_PROMPT, /一条走字面规则卡 Bug|空白圆圈眼/u);
  assert.match(DIRECTOR_PLAN_TOPICS_SYSTEM_PROMPT, /聚焦 2–4 位核心角色/u);
  const turnPromptText = directorPlanTurnPrompt({
    creatorContext,
    planState: createEmptyDirectorPlanState(),
    history: [],
    userInput: { freeText: "星找小姨银狼泡奶", answers: [] }
  });
  assert.match(turnPromptText, /优先聚焦 2–3 位核心人物/u);
  const draftPromptText = directorPlanDraftPrompt({ creatorContext, planState: createEmptyDirectorPlanState() });
  assert.doesNotMatch(draftPromptText, /默剧萌拍与贴身互动/u);
  assert.doesNotMatch(draftPromptText, /打破公式化结尾/u);
  const topicsPromptText = directorPlanTopicsPrompt({ creatorContext, count: 4 });
  assert.match(topicsPromptText, /40–150 字/u);
  assert.match(topicsPromptText, /50–180 字/u);

  const topicsSchema = directorPlanTopicsModelSchema();
  assert.equal(topicsSchema.$schema, undefined);
  assert.equal(topicsSchema.properties.topics.items.properties.title.pattern, undefined);
  assert.equal(topicsSchema.properties.topics.items.properties.title.minLength, 1);

  const demoWorkflow = new WorkflowService({
    clients: {},
    stageDefaults: { storyPlanner: { provider: "MiMo", model: "mimo-v2.6-pro", maxCompletionTokens: 32768 } }
  });
  const demoTopics = await demoWorkflow.createDirectorPlanTopics({
    creatorContext,
    count: 3,
    excludeTitles: ["阿岚：我只是严格按规矩办事！"]
  });
  assert.equal(demoTopics.metadata.storyPlanner.providerCalls, 0);
  assert.equal(demoTopics.topics.length, 3);
  assert.ok(!demoTopics.topics.some(item => item.title.includes("严格按规矩办事")));

  const validTopics = [
    {
      id: "T1",
      title: "阿岚：这把伞绝对不会漏雨",
      tagline: "嘴硬坚称自己修的雨伞天下第一，结果一出门反成移动花洒",
      openingHook: "门刚打开雨水顺伞骨灌进阿岚衣领，她面不改色说只是微风",
      coreConflict: "邻居家小猫撑荷叶从旁优雅走过，形成鲜明对照",
      escalationSecond: "阿岚硬把伞柄倒着举说这样排水更快，结果伞面瞬间反扣装满一兜雨水",
      endingTwist: "回家把伞收进门槛桶，桶里积水反而喷湿干毛巾",
      cast: ["阿岚", "小猫"],
      estimatedSeconds: 65,
      narrativeMode: "dramatic"
    },
    {
      id: "T2",
      title: "门灯半夜自动给外卖员鞠躬",
      tagline: "修错传感器的门灯见到提袋就闪烁行礼，引发整栋楼误会",
      openingHook: "深夜楼道黑灯瞎火，门灯突然咔哒一亮开始九十度点闪",
      coreConflict: "外卖小哥以为闹鬼当场放下宵夜狂奔下楼",
      escalationSecond: "路过邻居顺手捡起外卖袋刚想喊住小哥，门灯又对着邻居鞠了一躬把邻居也吓退三步",
      endingTwist: "阿岚穿着睡衣出来顺手拿走宵夜以为是门灯送的福利",
      cast: ["阿岚", "外卖员"],
      estimatedSeconds: 70,
      narrativeMode: "slice_of_life"
    }
  ];

  // 重复标题时触发 1 次诊断重试并成功通过
  const { workflow, requests } = liveWorkflow([
    { topics: [validTopics[0], { ...validTopics[1], title: validTopics[0].title }] },
    { topics: validTopics }
  ], { provider: "Gemini", model: "gemini-4-argon", thinkingLevel: "medium" });

  const retried = await workflow.createDirectorPlanTopics({ creatorContext, count: 2 });
  assert.equal(retried.topics.length, 2);
  assert.equal(retried.metadata.storyPlanner.providerCalls, 2);
  assert.equal(requests[0].thinkingLevel, "medium");
  assert.match(requests[1].prompt, /重复/u);

  // 启动隔离 server 验证 /series/style-bible 与 /topics HTTP 往返
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "dp-topics-server-"));
  const stateDir = path.join(tmpDir, "state");
  const mockLlm = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: JSON.stringify({ topics: validTopics }) }, finish_reason: "stop" }], usage: { prompt_tokens: 15, completion_tokens: 25, total_tokens: 40 } })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise(resolve => mockLlm.listen(0, "127.0.0.1", resolve));
  const mockPort = mockLlm.address().port;
  const reservation = http.createServer();
  const port = await new Promise(resolve => reservation.listen(0, "127.0.0.1", () => resolve(reservation.address().port)));
  await new Promise(resolve => reservation.close(resolve));
  const wfTmp = new WorkflowService();

  let serverProc = null;
  let logs = "";
  try {
    serverProc = spawn(process.execPath, ["--use-env-proxy", "server.js"], {
      cwd: path.resolve(import.meta.dirname, ".."),
      env: {
        ...process.env,
        PORT: String(port),
        QWEN_BASE_URL: `http://127.0.0.1:${mockPort}/v1`,
        QWEN_API_KEY: "fixture-key",
        MIMO_BASE_URL: "", DEFAULT_LLM_PROVIDER: "", DEFAULT_IMAGE_PROVIDER: "", DEFAULT_SHOT_VIDEO_PROVIDER: "",
        DEEPSEEK_API_KEY: "", CLAUDE_API_KEY: "", GEMINI_API_KEY: "", GEMINI_IMAGE_API_KEY: "",
        JIMENG_API_KEY: "", MINIMAX_API_KEY: "", SEEDANCE_API_KEY: "", KLING_API_KEY: "",
        WORKFLOW_PRODUCTION_STATE_DIR: stateDir,
        WORKFLOW_GROUNDING_KEY: wfTmp.groundingKey.toString("hex"),
        WORKFLOW_CHARACTER_BOUNDARY_KEY: wfTmp.characterBoundaryKey.toString("hex"),
        STAGE_MODEL_OUTPUT_LOG_DIR: path.join(tmpDir, "logs/stages")
      },
      stdio: ["ignore", "pipe", "pipe"]
    });
    serverProc.stdout.on("data", (d) => { logs += d; });
    serverProc.stderr.on("data", (d) => { logs += d; });
    const base = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 100; i++) {
      if (serverProc.exitCode !== null) throw new Error(logs);
      try {
        const health = await fetch(base + "/api/health");
        if (health.ok) break;
      } catch {}
      await new Promise(r => setTimeout(r, 50));
    }

    const preset = BUILTIN_STYLE_BIBLE_PRESETS[0];
    const sbSet = await fetch(base + "/api/director-agent/plan/series/style-bible", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        series: "测试圣经系列",
        styleBible: { presetId: preset.id, title: preset.title, content: preset.content, enabled: true }
      })
    });
    assert.equal(sbSet.status, 200);
    const sbJson = await sbSet.json();
    assert.equal(sbJson.styleBible.title, preset.title);

    const sbBad = await fetch(base + "/api/director-agent/plan/series/style-bible", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ series: "测试圣经系列", styleBible: { title: "", content: "x" } })
    });
    assert.equal(sbBad.status, 400);

    const topicsRes = await fetch(base + "/api/director-agent/plan/topics", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ series: "测试圣经系列", creatorContext, count: 2 })
    });
    assert.equal(topicsRes.status, 200);
    const topicsJson = await topicsRes.json();
    assert.equal(topicsJson.ok, true);
    assert.equal(topicsJson.result.topics.length, 2);
    assert.equal(topicsJson.result.styleBible.title, preset.title);

    const topicsBad = await fetch(base + "/api/director-agent/plan/topics", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ series: "测试圣经系列", creatorContext, count: 9 })
    });
    assert.equal(topicsBad.status, 400);
  } finally {
    serverProc?.kill("SIGTERM");
    mockLlm.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("系列梗工坊 /api/director-agent/plan/library/meme-research：参数校验、演示模式、Gemini 联网 Grounding 与非 Gemini 诚实降级", async t => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "mimo-meme-research-"));
  t.after(() => fs.rm(tmpDir, { recursive: true, force: true }));
  const { DirectorPlanLibrary } = await import("../src/director-plan-library.js");
  const lib = new DirectorPlanLibrary(path.join(tmpDir, "library.sqlite"), "test-secret");
  await lib.save({ series: "星铁", kind: "character", subject: "刃", facet: "默认形象", detail: "沉默严肃的二舅", aliases: ["刀哥"] });

  const demoWf = new WorkflowService({ directorPlanLibrary: lib, clients: {} });
  await assert.rejects(() => demoWf.researchDirectorPlanMeme({ query: "" }), InputError);
  await assert.rejects(() => demoWf.researchDirectorPlanMeme({ query: "寿来", unknownField: 1 }), InputError);

  const demo = await demoWf.researchDirectorPlanMeme({ series: "星铁", query: "寿来", hint: "给肥猫称重" });
  assert.equal(demo.metadata.storyPlanner.providerCalls, 0);
  assert.equal(demo.grounding.searched, false);
  assert.equal(demo.grounding.grounded, false);
  assert.ok(demo.research.variants.length >= 2);
  assert.ok(demo.research.pattern.includes("寿来"));

  const sampleResearch = {
    subject: "寿来",
    origin: "网络二创与谐音召唤梗",
    meaning: "用肃杀庄重的召唤口吻祈求一件日常小愿望",
    pattern: "「X来！」——同音替字 + 严肃召唤语气配日常小愿望",
    scene: "称重、抽卡、催泡奶等有执念的日常场面",
    detail: "刃盯着电子秤严肃低喝一声「瘦来！」，结果数字反涨半斤。",
    terms: ["称重", "谐音", "许愿"],
    url: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/ephemeral-token",
    knownVariants: ["瘦来！", "财来！"],
    variants: [
      { name: "瘦来！", axis: "谐音替字", angle: "刃帮肥猫称重", delivery: "刃严肃低喝「瘦来！」，电子秤立刻往上蹦了两格。" },
      { name: "奶来！", axis: "人设错位", angle: "幼年星找银狼泡奶", delivery: "星抱空奶瓶一本正经大喊「奶来！」。" }
    ]
  };

  // Gemini 分支：必须开启 googleSearch 并回传真实 grounding 来源，且 prompt 携带系列人物
  const geminiReqs = [];
  const geminiWf = new WorkflowService({
    directorPlanLibrary: lib,
    clients: {
      Gemini: {
        async requestCompletion(req) {
          geminiReqs.push(req);
          req.onGrounding?.({
            webSearchQueries: ["寿来 梗 出处"],
            sources: [{ title: "寿来梗百科", uri: "https://example.com/shoulai" }]
          });
          return { content: JSON.stringify(sampleResearch), finishReason: "stop" };
        }
      }
    },
    stageDefaults: {
      storyPlanner: { provider: "Gemini", model: GEMINI_4_STAGE_DEFAULTS.storyPlanner.model, thinkingLevel: "high", maxCompletionTokens: 16384 }
    }
  });
  const gemOut = await geminiWf.researchDirectorPlanMeme({ series: "星铁", query: "寿来", hint: "肥猫称重" });
  assert.equal(geminiReqs[0].googleSearch, true);
  assert.equal(geminiReqs[0].thinkingLevel, "medium", "查梗应将 high 上限收口到 medium 以保响应轻快");
  assert.ok(geminiReqs[0].prompt.includes("沉默严肃的二舅"));
  assert.equal(gemOut.grounding.searched, true);
  assert.equal(gemOut.grounding.grounded, true);
  assert.deepEqual(gemOut.grounding.queries, ["寿来 梗 出处"]);
  assert.equal(gemOut.grounding.sources[0].uri, "https://example.com/shoulai");
  assert.equal(gemOut.research.url, "", "临时 vertexaisearch 跳转链接不写入持久化 url 字段");
  assert.equal(gemOut.research.variants[0].name, "瘦来！");

  // 非 Gemini 分支：不得发 googleSearch，也不得伪装已联网核验
  const qwenReqs = [];
  const qwenWf = new WorkflowService({
    directorPlanLibrary: lib,
    clients: {
      Qwen: {
        async requestCompletion(req) {
          qwenReqs.push(req);
          return { content: JSON.stringify(sampleResearch), finishReason: "stop" };
        }
      }
    },
    stageDefaults: {
      storyPlanner: { provider: "Qwen", model: "qwen3.7-max", maxCompletionTokens: 16384 }
    }
  });
  const qwenOut = await qwenWf.researchDirectorPlanMeme({ series: "星铁", query: "寿来" });
  assert.equal(qwenReqs[0].googleSearch, undefined);
  assert.equal(qwenOut.grounding.searched, false);
  assert.equal(qwenOut.grounding.grounded, false);
  assert.match(qwenOut.grounding.notice, /不支持联网搜索/u);
});

test("6 套具象喜剧剧情机关与极简创作标准：对话/查梗/无引擎库选题注入机关，生活片段保持豁免", async () => {
  const { PURE_COMEDY_STANDARD, COMEDY_PLOT_ENGINES, COMEDY_ACCELERATOR_NOTE, comedyEnginesPromptSection } = await import("../src/director-plan-comedy-engines.js");
  const { directorPlanMemeResearchPrompt } = await import("../src/director-plan-meme-research.js");
  assert.equal(COMEDY_PLOT_ENGINES.length, 6);
  assert.ok(PURE_COMEDY_STANDARD.length > 100 && PURE_COMEDY_STANDARD.length <= 450, `标准应极简精炼，实测 ${PURE_COMEDY_STANDARD.length}`);
  assert.match(PURE_COMEDY_STANDARD, /日常原生/u);
  assert.match(PURE_COMEDY_STANDARD, /单核递进.*把荒诞设定当真事演到底/u);
  assert.match(PURE_COMEDY_STANDARD, /画面好笑.*关掉声音光看画面也能笑出声/u);
  assert.match(comedyEnginesPromptSection({ role: "turn" }), /暗箱假成功与延迟揭底/u, "Turn 阶段应注入 6 套具象喜剧机关");
  assert.match(comedyEnginesPromptSection({ role: "turn" }), new RegExp(COMEDY_ACCELERATOR_NOTE.slice(0, 12), "u"));
  assert.match(comedyEnginesPromptSection({ role: "topics" }), /暗箱假成功与延迟揭底/u, "无故事引擎库时 Topics 可注入 6 套具象机关");

  const researchPrompt = directorPlanMemeResearchPrompt({ query: "寿来", webSearchEnabled: true });
  assert.match(researchPrompt, /暗箱假成功与延迟揭底/u);
  const turnPrompt = directorPlanTurnPrompt({ creatorContext, planState: createEmptyDirectorPlanState(), history: [], userInput: { freeText: "想写日常喜剧", answers: [] } });
  assert.ok(turnPrompt.includes(PURE_COMEDY_STANDARD));
  assert.ok(turnPrompt.includes("暗箱假成功与延迟揭底"), "规划对话阶段应提供具象喜剧剧情机关");
  assert.match(turnPrompt, /45–75 秒短片优先聚焦 2–3 位核心人物/u);
  const topicsWithoutLibrary = directorPlanTopicsPrompt({ creatorContext, count: 4, hasStoryEngines: false });
  assert.ok(topicsWithoutLibrary.includes("暗箱假成功与延迟揭底"), "无故事引擎库时选题阶段注入 6 套机关保底");
  const topicsWithLibrary = directorPlanTopicsPrompt({ creatorContext, count: 4, hasStoryEngines: true });
  assert.ok(!topicsWithLibrary.includes("暗箱假成功与延迟揭底"), "已启用外部故事引擎库时选题阶段不重复塞旧机关表");
  assert.doesNotMatch(topicsWithLibrary, /反藏底|严禁「藏底式寻物/u, "已清空事后堆叠的反藏底补丁规则");
  const comedyDraftPrompt = directorPlanDraftPrompt({
    creatorContext,
    planState: createEmptyDirectorPlanState(),
    styleBible: { presetId: "comedy-contrast-45ep", title: BUILTIN_STYLE_BIBLE_PRESETS[0].title }
  });
  assert.ok(comedyDraftPrompt.includes(PURE_COMEDY_STANDARD), "喜剧成稿统一对齐三条纯正标准");
  assert.doesNotMatch(comedyDraftPrompt, /喜剧血肉与笑点密度硬标尺|反藏底铁律/u, "已清空成稿阶段的堆叠补丁");
  assert.match(comedyDraftPrompt, /带说话口吻的宣誓、呐喊、玩梗名台词或口语吐槽写成正式角色台词行.*无声逻辑等式\/图解/u, "成稿硬规则应保留逻辑等式气泡同时让开口金句进台词行");
  assert.match(comedyDraftPrompt, /符合自然动机与物理因果/u);
  const quietDraftPrompt = directorPlanDraftPrompt({
    creatorContext: { ...creatorContext, vertical: "写实温情短片", characterArtStyle: "水彩手绘" },
    planState: { ...createEmptyDirectorPlanState(), narrativeMode: "slice_of_life" },
    styleBible: null
  });
  assert.doesNotMatch(quietDraftPrompt, /## 喜剧成稿标准/u, "非喜剧生活片段不强塞喜剧成稿标准");
});

test("成稿两步终审（Script Doctor）：五维清单校验、锁定台词被误删时带诊断重试、风格圣经自适应与演示模式", async () => {
  const lockedLine = "别怕，毛巾在这。";
  const planState = {
    ...createEmptyDirectorPlanState(),
    workingTitle: "雨夜的猫",
    narrativeMode: "dramatic",
    premise: "阿岚在雨夜救小猫",
    confirmed: [{ id: "D1", topic: "起点", statement: "雨夜发现小猫" }],
    lockedDialogue: [lockedLine]
  };
  const initialDraftAnswer = {
    title: "雨夜的猫",
    storyText: "**1　外　楼道口　雨夜　（0–30 秒）**\n\n今天雨真大。阿岚递出干毛巾。\n\n> 阿岚：别怕，毛巾在这。\n> 阿岚：哇，真是太暖心了！",
    estimatedSeconds: 30,
    suggestedFixedCharacter: "",
    suggestedVertical: "",
    dialogueLines: [
      { speaker: "阿岚", line: lockedLine },
      { speaker: "阿岚", line: "哇，真是太暖心了！" }
    ],
    aiFilledDetails: ["补了干毛巾"],
    notes: ["初稿完成"]
  };
  const baseAuditItems = DIRECTOR_PLAN_DRAFT_AUDIT_DIMENSIONS.map((dimension, index) => ({
    dimension,
    status: index >= 3 ? "revised" : "passed",
    finding: index >= 3 ? `发现第 ${index + 1} 项问题` : "通过",
    action: index >= 3 ? `完成第 ${index + 1} 项精修` : "无须修改"
  }));

  const baseSoul = {
    coreIntent: "阿岚在暴雨楼道里嘴上克制简短、动作却先把干毛巾护在怀里递给流浪小猫的反差温柔。",
    signatureMoment: "小猫迟疑一秒后一头钻进干毛巾、阿岚保持蹲姿屏住呼吸的静音定格。"
  };
  const baseCreativeEdits = [
    {
      beatLabel: "第 1 场 · 递毛巾与小猫反应",
      beforeAnchor: "今天雨真大。阿岚递出干毛巾。",
      diagnosis: "开场天气交代和直白递毛巾偏像流水账说明，缺少雨势压迫与小猫试探的动作细节。",
      upgradePlan: "改成暴雨砸在屋檐上、阿岚先蹲低身子稳稳递出干毛巾，小猫迟疑一秒才一头钻进去。",
      expectedEffect: "不用嘴替喊暖心，观众一眼就能从试探到钻进毛巾的停顿里感受到信任建立。"
    }
  ];
  const baseCuts = [
    {
      target: "结尾「哇，真是太暖心了！」自夸嘴替台词",
      reason: "把情绪直接说破会冲淡静音定格余韵，删掉后把时间留给钻毛巾动作。"
    }
  ];

  // 1. 契约校验：重复维度拒收、空泛戏眼拒收、虚构初稿锚点拒收、列了升维却未改正文拒收
  assert.throws(
    () => ensureDirectorPlanDraftPolishContract({
      ...initialDraftAnswer,
      storySoul: baseSoul,
      creativeEdits: [],
      cuts: [],
      auditSummary: "完成排雷",
      auditItems: [baseAuditItems[0], baseAuditItems[0], baseAuditItems[2], baseAuditItems[3], baseAuditItems[4]]
    }, { creatorContext, planState }),
    (err) => err instanceof OutputContractError && err.details.some((d) => d.code === "DIRECTOR_PLAN_POLISH_DUPLICATE_DIMENSION")
  );
  assert.throws(
    () => ensureDirectorPlanDraftPolishContract({
      ...initialDraftAnswer,
      storySoul: { coreIntent: "表现人物的淘气可爱", signatureMoment: "小猫钻进干毛巾定格" },
      creativeEdits: [],
      cuts: [],
      auditSummary: "走过场",
      auditItems: baseAuditItems
    }, { creatorContext, planState, initialDraft: initialDraftAnswer }),
    (err) => err instanceof OutputContractError && err.details.some((d) => d.code === "DIRECTOR_PLAN_POLISH_GENERIC_SOUL")
  );
  assert.throws(
    () => ensureDirectorPlanDraftPolishContract({
      ...initialDraftAnswer,
      storyText: "**1　外　楼道口　雨夜　（0–24 秒）**\n\n暴雨砸在屋檐上，阿岚蹲下递出干毛巾。\n\n> 阿岚：别怕，毛巾在这。",
      dialogueLines: [{ speaker: "阿岚", line: lockedLine }],
      storySoul: baseSoul,
      creativeEdits: [{
        ...baseCreativeEdits[0],
        beforeAnchor: "初稿里根本不存在的一句假台词"
      }],
      cuts: [],
      auditSummary: "虚构锚点",
      auditItems: baseAuditItems
    }, { creatorContext, planState, initialDraft: initialDraftAnswer }),
    (err) => err instanceof OutputContractError && err.details.some((d) => d.code === "DIRECTOR_PLAN_POLISH_ANCHOR_NOT_FOUND")
  );
  assert.throws(
    () => ensureDirectorPlanDraftPolishContract({
      ...initialDraftAnswer,
      storySoul: baseSoul,
      creativeEdits: baseCreativeEdits,
      cuts: [],
      auditSummary: "口头说改了但正文一字未动",
      auditItems: baseAuditItems
    }, { creatorContext, planState, initialDraft: initialDraftAnswer }),
    (err) => err instanceof OutputContractError && err.details.some((d) => d.code === "DIRECTOR_PLAN_POLISH_EDITS_NOT_APPLIED")
  );
  // 合法反例：初稿演法确实已饱满时，creativeEdits 与 cuts 为空数组可合法保留原稿（reviewOutcome: "retained", revisedCount: 0）
  const retainedValid = ensureDirectorPlanDraftPolishContract({
    ...initialDraftAnswer,
    storySoul: baseSoul,
    creativeEdits: [],
    cuts: [],
    auditSummary: "初稿动作与台词节奏已饱满，原样保留。",
    auditItems: DIRECTOR_PLAN_DRAFT_AUDIT_DIMENSIONS.map((dimension) => ({
      dimension,
      status: "passed",
      finding: "通过",
      action: "无须修改"
    }))
  }, { creatorContext, planState, initialDraft: initialDraftAnswer });
  assert.equal(retainedValid.finalReview.reviewOutcome, "retained");
  assert.equal(retainedValid.finalReview.revisedCount, 0);

  // 2. 真实两步流：第 1 次终审误删锁定台词被拦截并带诊断重试，第 2 次补回并通过
  const polishDropLocked = {
    ...initialDraftAnswer,
    storySoul: baseSoul,
    creativeEdits: baseCreativeEdits,
    cuts: baseCuts,
    auditSummary: "已砍掉废话台词",
    auditItems: baseAuditItems,
    storyText: "**1　外　楼道口　雨夜　（0–24 秒）**\n\n阿岚直接蹲下递出干毛巾，小猫蹭了蹭毛巾定格。",
    estimatedSeconds: 24,
    dialogueLines: []
  };
  const polishGood = {
    ...initialDraftAnswer,
    storySoul: baseSoul,
    creativeEdits: baseCreativeEdits,
    cuts: baseCuts,
    auditSummary: "砍掉开场天气废话与结尾嘴替总结，强化小猫试探钻毛巾微动作并保留锁定台词",
    auditItems: [...baseAuditItems].reverse(),
    storyText: "**1　外　楼道口　雨夜　（0–24 秒）**\n\n暴雨砸在屋檐上，阿岚蹲下递出干毛巾。\n\n> 阿岚：别怕，毛巾在这。\n\n小猫迟疑一秒，一头钻进毛巾里，静音一秒定格。",
    estimatedSeconds: 24,
    dialogueLines: [{ speaker: "阿岚", line: lockedLine }]
  };
  const { workflow, requests } = liveWorkflow([initialDraftAnswer, polishDropLocked, polishGood]);
  const res = await workflow.createDirectorPlanDraft({
    creatorContext,
    planState,
    draftFormat: "sceneScript",
    enableFinalReview: true
  });
  assert.equal(requests.length, 3, "初稿 1 次 + 终审被拦 1 次 + 带诊断重试 1 次");
  assert.equal(requests[1].systemPrompt, DIRECTOR_PLAN_DRAFT_POLISH_SYSTEM_PROMPT);
  assert.match(requests[1].prompt, new RegExp(DIRECTOR_PLAN_DRAFT_POLISH_MARKER, "u"));
  assert.match(requests[2].prompt, /DIRECTOR_PLAN_LOCKED_DIALOGUE_MISSING/u);
  assert.equal(res.draft.storyText, polishGood.storyText);
  assert.equal(res.draft.initialDraft.storyText, initialDraftAnswer.storyText);
  assert.equal(res.draft.finalReview.reviewOutcome, "revised");
  assert.equal(res.draft.finalReview.revisedCount, 2);
  assert.equal(res.draft.finalReview.storySoul.coreIntent, baseSoul.coreIntent);
  assert.equal(res.draft.finalReview.creativeEdits.length, 1);
  assert.equal(res.draft.finalReview.cuts.length, 1);
  assert.deepEqual(res.draft.finalReview.auditItems.map((i) => i.dimension), DIRECTOR_PLAN_DRAFT_AUDIT_DIMENSIONS);
  assert.equal(res.metadata.storyPlanner.providerCalls, 3);
  assert.equal(res.metadata.storyPlanner.steps[0].step, "draft");
  assert.equal(res.metadata.storyPlanner.steps[0].providerCalls, 1);
  assert.equal(res.metadata.storyPlanner.steps[1].step, "finalReview");
  assert.equal(res.metadata.storyPlanner.steps[1].providerCalls, 2);

  // 3. 风格圣经自适应：喜剧模式突出「这篇文章主要想表现什么 + 定制画面升维工具箱（无固定配额）」；非喜剧生活流不强塞喜剧标尺
  const comedyPrompt = directorPlanDraftPolishPrompt({
    creatorContext,
    planState,
    initialDraft: initialDraftAnswer,
    styleBible: { presetId: "comedy-contrast-45ep", title: BUILTIN_STYLE_BIBLE_PRESETS[0].title },
    recentDraftBriefs: ["上一集：不许下椅子 —— 标志画面：拍椅面证明一步没下来"]
  });
  assert.match(comedyPrompt, /精修标尺（单核递进处境喜剧）/u);
  assert.match(comedyPrompt, /把荒诞当真事捅到底/u);
  assert.match(comedyPrompt, /Cold Open/u);
  assert.match(comedyPrompt, /压缩冗余台词（约 20%–30%/u);
  assert.match(comedyPrompt, /动作物理因果/u);
  assert.match(comedyPrompt, /这篇文章主要想表现什么？（storySoul）/u);
  assert.match(comedyPrompt, /严禁当成每集必刷的死配额或固定模板/u);
  assert.doesNotMatch(comedyPrompt, /主动分布 2–4 处/u);
  assert.match(comedyPrompt, /带说话口吻的宣誓、呐喊或名台词写成正式台词行.*无声逻辑等式\/图解/u);
  assert.match(comedyPrompt, /交代事项或日常嘱托用自然家常口吻.*日常小动作/u);
  assert.match(comedyPrompt, /本系列近期已拍成稿参考/u);
  assert.match(comedyPrompt, /伪冷幽默|谜语人尾句/u);
  assert.match(comedyPrompt, /AI 书面小品腔与伪科学造词挽尊/u);
  assert.match(DIRECTOR_PLAN_DRAFT_POLISH_SYSTEM_PROMPT, /未被列入 lockedDialogue 的初稿台词/u);
  assert.match(requests[0].prompt, /交代日常事务或定规矩时.*熟人随口托付的家常口吻.*手头正在做的日常小事/u);
  const comedyDraftPrompt = directorPlanDraftPrompt({
    creatorContext,
    planState,
    styleBible: { presetId: "comedy-contrast-45ep", title: BUILTIN_STYLE_BIBLE_PRESETS[0].title }
  });
  assert.match(comedyDraftPrompt, /Q 版萌系表情与动作主动加戏.*O_O 空白圆圈眼、纯黑豆豆眼、旋转蚊香眼/u);
  const quietPrompt = directorPlanDraftPolishPrompt({
    creatorContext: { ...creatorContext, vertical: "写实温情短片", characterArtStyle: "水彩手绘" },
    planState: { ...planState, narrativeMode: "slice_of_life" },
    initialDraft: initialDraftAnswer,
    styleBible: null
  });
  assert.doesNotMatch(quietPrompt, /精修标尺（单核递进处境喜剧）/u);
  assert.doesNotMatch(quietPrompt, /动画微演出工具箱/u);
  const quietDraftPrompt = directorPlanDraftPrompt({
    creatorContext: { ...creatorContext, vertical: "写实温情短片", characterArtStyle: "水彩手绘" },
    planState: { ...planState, narrativeMode: "slice_of_life" },
    styleBible: null
  });
  assert.doesNotMatch(quietDraftPrompt, /Q 版萌系表情与动作主动加戏/u);

  // 4. 非法 enableFinalReview 类型拒收
  await assert.rejects(
    workflow.createDirectorPlanDraft({ creatorContext, planState, enableFinalReview: "yes" }),
    (err) => err instanceof InputError && /enableFinalReview/u.test(err.message)
  );

  // 5. 演示模式也返回五维清单与初稿备份，调用次数为 0
  const demoWf = new WorkflowService({ clients: {}, stageDefaults: {} });
  const demoRes = await demoWf.createDirectorPlanDraft({
    creatorContext,
    planState,
    enableFinalReview: true
  });
  assert.equal(demoRes.metadata.storyPlanner.providerCalls, 0);
  assert.equal(demoRes.draft.finalReview.auditItems.length, 5);
  assert.ok(demoRes.draft.initialDraft.storyText);
});

test("故事规划中止传播：在 runWithDurableTaskContext 中 abort 会立刻中断进行中的成稿两步终审且不重试也不跑第 2 步", async () => {
  const { runWithDurableTaskContext, durableProviderAbortSignal } = await import("../src/durable-task-context.js");
  const controller = new AbortController();
  let calls = 0;
  const started = Promise.withResolvers();
  const client = {
    requestCompletion: async () => {
      calls += 1;
      const signal = durableProviderAbortSignal(null);
      started.resolve();
      await new Promise((_, reject) => {
        if (signal.aborted) return reject(signal.reason);
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    }
  };
  const workflow = new WorkflowService({
    clients: { MiMo: client },
    stageDefaults: { storyPlanner: { provider: "MiMo", model: "mimo-v2.6-pro", maxCompletionTokens: 32768 } }
  });
  const planState = {
    ...createEmptyDirectorPlanState(),
    premise: "雨夜救猫",
    confirmed: [{ id: "D1", topic: "起点", statement: "雨夜发现小猫" }]
  };
  const abortErr = Object.assign(new Error("请求已被用户停止"), { name: "AbortError", code: "CLIENT_REQUEST_ABORTED" });
  const runPromise = runWithDurableTaskContext({ signal: controller.signal }, () =>
    workflow.createDirectorPlanDraft({ creatorContext, planState, enableFinalReview: true })
  );
  await started.promise;
  controller.abort(abortErr);
  await assert.rejects(runPromise, (err) => err?.code === "CLIENT_REQUEST_ABORTED");
  assert.equal(calls, 1, "中止后不得触发 coordinator 重试，也不得进入第 2 步终审");
});

test("AI 选题极简重设计：角色优先去盲抽表格、多人常驻群像不霸屏、跨会话 topic_history 避重与成稿入档", async (t) => {
  const { buildTopicsDiversityBrief } = await import("../src/director-plan-comedy-engines.js");
  const { DirectorPlanLibrary } = await import("../src/director-plan-library.js");

  // 1. 极简角色优先引导：不再输出旧 8 大母型或随机 5 维表格，多人常驻群像不强行单人霸屏
  const brief = buildTopicsDiversityBrief({
    count: 6,
    characterNames: ["星", "刃", "银狼", "卡芙卡", "流萤"],
    fixedName: "卡芙卡",
    hasStyleBible: true
  });
  assert.ok(brief.length < 500, `引导应极简精炼，实测 ${brief.length}`);
  assert.match(brief, /角色优先、整批丰富/u);
  assert.match(brief, /右侧暂存「卡芙卡」仅作参考/u);
  assert.doesNotMatch(brief, /梗籽 T1：|喜剧切口：/u, "不再输出旧版随机盲抽表格");
  assert.doesNotMatch(brief, /哥伦比娅|桑多涅|菈乌玛|月神|愚人众|柠檬水|欧气|贡品/u, "不得夹带特定他作角色或专属设定词");
  assert.ok(DIRECTOR_PLAN_TOPICS_SYSTEM_PROMPT.length < 600, `选题系统提示词应保持极简干净，实测 ${DIRECTOR_PLAN_TOPICS_SYSTEM_PROMPT.length}`);
  assert.match(DIRECTOR_PLAN_TOPICS_SYSTEM_PROMPT, /单核递进处境喜剧/u);
  assert.match(DIRECTOR_PLAN_TOPICS_SYSTEM_PROMPT, /日常原生/u);
  assert.match(DIRECTOR_PLAN_TOPICS_SYSTEM_PROMPT, /单核递进/u);
  assert.match(DIRECTOR_PLAN_TOPICS_SYSTEM_PROMPT, /画面好笑/u);

  // 2. 多人常驻群像未点名时不锁死单主角，作者在方向栏明确点名时才锁单主角
  const promptWithBible = directorPlanTopicsPrompt({
    creatorContext: { ...creatorContext, fixedCharacter: "卡芙卡，优雅大家长" },
    count: 6,
    hasStyleBible: true,
    hasStoryEngines: true,
    diversityBrief: brief,
    ensembleNames: ["星", "刃", "银狼", "卡芙卡", "流萤"],
    recentTopics: [
      { title: "客厅猫洞缩水事件", tagline: "肥猫卡猫洞二舅嘴硬", cast: ["刃", "星"], source: "topic" },
      { title: "电焊面罩叫早", tagline: "抄温柔叫早作业结果推商用华夫饼机", cast: ["银狼", "流萤", "星"], source: "draft" }
    ]
  });
  assert.ok(!promptWithBible.includes("## 可选喜剧剧情机关"), "已启用故事引擎库时不重复注入 6 套喜剧机关");
  assert.match(promptWithBible, /群像选角.*自由挑最对味的 2–4 位搭档/u);
  assert.doesNotMatch(promptWithBible, /每条 cast 须包含/u);
  assert.match(promptWithBible, /## 已出稿集数.*\[已出稿\] 电焊面罩叫早.*抄温柔叫早作业/su);
  assert.match(promptWithBible, /## 近期刷过的标题.*「客厅猫洞缩水事件」/su);
  assert.doesNotMatch(promptWithBible, /肥猫卡猫洞二舅嘴硬/u, "未采用的旧选题只留标题避重名，不注入冗长简介干扰构思");

  const promptExplicitFixed = directorPlanTopicsPrompt({
    creatorContext: { ...creatorContext, fixedCharacter: "卡芙卡，优雅大家长" },
    direction: "这批专门写卡芙卡的日常反差",
    count: 6,
    hasStyleBible: true,
    ensembleNames: ["星", "刃", "银狼", "卡芙卡", "流萤"]
  });
  assert.match(promptExplicitFixed, /每条 cast 须包含.*卡芙卡/u);

  // 3. 端到端跨会话避重：第一轮生成的选题自动入库；第二轮即使 excludeTitles=[] 也能在 prompt 里看到历史摘要并拦截复读标题
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "dp-topic-diversity-"));
  t.after(() => fs.rm(tmpDir, { recursive: true, force: true }));
  const library = new DirectorPlanLibrary(path.join(tmpDir, "library.sqlite"), "test-secret");
  const series = "星铁实测";
  await library.save({ series, kind: "character", subject: "阿岚", facet: "默认形象", detail: "主角" });
  await library.save({ series, kind: "character", subject: "小满", facet: "默认形象", detail: "搭档" });
  await library.save({ series, kind: "character", subject: "团团", facet: "默认形象", detail: "小猫" });
  library.setStyleBible({
    series,
    styleBible: { title: "轻喜剧圣经", content: "1. 系列定位\n日常轻喜剧。", enabled: true }
  });

  const batch1 = [
    {
      id: "T1",
      title: "距离便利店关门还有三分钟",
      tagline: "阿岚和小满为了最后一份限定饭团冲刺结账。",
      openingHook: "便利店门帘刚拉一半，阿岚举着零钱包冲进门。",
      coreConflict: "自助扫码机偏偏读不出条形码，两人现场轮流摆角度。",
      escalationSecond: "小满干脆抱着饭团原地转圈对准扫码枪，把店员看呆两秒。",
      endingTwist: "店员微笑递出刚上架的新一盘热饭团。",
      cast: ["阿岚", "小满"],
      estimatedSeconds: 55,
      narrativeMode: "slice_of_life"
    },
    {
      id: "T2",
      title: "雨伞为什么越撑越小",
      tagline: "雨天接人时三人挤一把折叠伞引发的平衡拉锯。",
      openingHook: "地铁口暴雨倾盆，阿岚撑开一把迷你折叠伞。",
      coreConflict: "为了护住小猫不淋雨，三人默契把伞越歪越离谱。",
      escalationSecond: "路边起风伞沿越压越低，两人半个肩膀全露在雨里还互相让伞。",
      endingTwist: "到家门口时只有团团一根毛没湿。",
      cast: ["阿岚", "团团"],
      estimatedSeconds: 60,
      narrativeMode: "dramatic"
    }
  ];
  const batch2DupThenFresh = [
    {
      topics: [
        batch1[0],
        { ...batch1[1], title: "停电半小时的阳台露营" }
      ]
    },
    {
      topics: [
        { ...batch1[0], title: "谁把邻居家盆栽搬进电梯了" },
        { ...batch1[1], title: "停电半小时的阳台露营" }
      ]
    }
  ];
  const draftOut = {
    title: "谁把邻居家盆栽搬进电梯了",
    storyText: "**1　内　电梯　日　（0–30 秒）**\n\n阿岚捧着一大盆龟背竹站在电梯角落。",
    estimatedSeconds: 30,
    suggestedFixedCharacter: "",
    suggestedVertical: "",
    dialogueLines: [],
    aiFilledDetails: [],
    notes: []
  };
  const batch3 = [
    { ...batch1[0], title: "理发店门口的五分钟犹豫" },
    { ...batch1[1], title: "超市试吃台前的沉默对峙" }
  ];

  const requests = [];
  const answers = [{ topics: batch1 }, ...batch2DupThenFresh, draftOut, { topics: batch3 }];
  const client = {
    requestCompletion: async (request) => {
      requests.push(request);
      const next = answers.shift();
      return { content: JSON.stringify(next), finishReason: "stop", usage: { promptTokens: 20, completionTokens: 20, totalTokens: 40 } };
    }
  };
  const workflow = new WorkflowService({
    clients: { MiMo: client },
    stageDefaults: { storyPlanner: { provider: "MiMo", model: "mimo-v2.6-pro", maxCompletionTokens: 32768 } },
    directorPlanLibrary: library
  });

  const r1 = await workflow.createDirectorPlanTopics({ series, creatorContext, count: 2 });
  assert.equal(r1.topics.length, 2);
  assert.ok(!requests[0].prompt.includes("## 可选喜剧剧情机关"), "已启用圣经时首次请求也不应双重注入机关表");

  // 模拟刷新后的全新会话（不传 excludeTitles）：仍应带上第一轮的历史并拦截重复标题触发重试
  const r2 = await workflow.createDirectorPlanTopics({ series, creatorContext, count: 2 });
  assert.equal(r2.topics[0].title, "谁把邻居家盆栽搬进电梯了");
  assert.match(requests[1].prompt, /距离便利店关门还有三分钟/u, "跨会话应把历史选题注入 prompt");
  assert.match(requests[2].prompt, /DIRECTOR_PLAN_TOPIC_DUPLICATES_EXCLUDED/u, "重复历史标题应触发硬校验重试");

  // 成稿生成后，自动以 draft 身份记入 topic_history，供后续选题标出 [已出稿]
  await workflow.createDirectorPlanDraft({
    series,
    creatorContext,
    planState: { ...createEmptyDirectorPlanState(), premise: "电梯偶遇邻居大盆栽" },
    enableFinalReview: false
  });
  await workflow.createDirectorPlanTopics({ series, creatorContext, count: 2 });
  assert.match(requests[4].prompt, /\[已出稿\] 谁把邻居家盆栽搬进电梯了/u);
});

test("剧情终审精修使用独立阶段 storyPlannerReview：初稿跑重模型，终审跑轻量模型并支持单独覆盖", async () => {
  const requests = [];
  const draftOut = {
    title: "电梯超重谜案",
    storyText: "**1　内　电梯　日　（0–30 秒）**\n\n阿岚抱猫进电梯，超重警报立刻响起。",
    estimatedSeconds: 30,
    suggestedFixedCharacter: "",
    suggestedVertical: "",
    dialogueLines: [],
    aiFilledDetails: [],
    notes: []
  };
  const polishOut = {
    ...draftOut,
    storyText: "**1　内　电梯　日　（0–30 秒）**\n\n阿岚单手抱猫刚迈进电梯半步，超重红灯立刻连闪三下。",
    storySoul: {
      coreIntent: "阿岚自信单手抱猫觉得小猫很轻，电梯超重红灯却一秒打脸的体面崩塌。",
      signatureMoment: "阿岚一只脚悬在电梯门槛内、低头与怀里胖猫面面相觑的红灯闪烁定格。"
    },
    creativeEdits: [
      {
        beatLabel: "第 1 场 · 迈进电梯触发警报",
        beforeAnchor: "阿岚抱猫进电梯，超重警报立刻响起。",
        diagnosis: "初稿平铺直叙缺少动作反差。",
        upgradePlan: "改成单手轻松抱猫刚迈进半步，红灯立刻连闪三下。",
        expectedEffect: "强化举重若轻与瞬间被打脸的视觉喜剧感。"
      }
    ],
    cuts: [],
    auditSummary: "强化进电梯触发红灯的动作反差",
    auditItems: DIRECTOR_PLAN_DRAFT_AUDIT_DIMENSIONS.map((dimension, index) => ({
      dimension,
      status: index === 3 ? "revised" : "passed",
      finding: index === 3 ? "开场视觉动作偏平" : "通过",
      action: index === 3 ? "收紧开场视觉动作" : "无须修改"
    }))
  };
  const answers = [draftOut, polishOut, draftOut, polishOut, draftOut, polishOut];
  const geminiClient = {
    async requestCompletion(request) {
      requests.push(request);
      return { content: JSON.stringify(answers.shift()), finishReason: "stop", usage: { promptTokens: 20, completionTokens: 20, totalTokens: 40 } };
    }
  };
  const workflow = new WorkflowService({
    clients: { Gemini: geminiClient },
    stageDefaults: {
      storyPlanner: { provider: "Gemini", model: "gemini-4-neon", thinkingLevel: "high", maxCompletionTokens: 32768 },
      storyPlannerReview: { provider: "Gemini", model: "gemini-4-hydrogen", thinkingLevel: "medium", maxCompletionTokens: 32768 }
    }
  });

  const result = await workflow.createDirectorPlanDraft({
    creatorContext,
    planState: { ...createEmptyDirectorPlanState(), premise: "电梯超重谁的锅" },
    enableFinalReview: true
  });
  assert.equal(requests.length, 2);
  assert.equal(requests[0].model, "gemini-4-neon");
  assert.equal(requests[0].thinkingLevel, "high");
  assert.equal(requests[1].model, "gemini-4-hydrogen");
  assert.equal(requests[1].thinkingLevel, "medium");
  assert.equal(result.metadata.storyPlanner.model, "gemini-4-neon");
  assert.equal(result.metadata.storyPlannerReview.model, "gemini-4-hydrogen");
  assert.equal(result.metadata.storyPlanner.steps[0].model, "gemini-4-neon");
  assert.equal(result.metadata.storyPlanner.steps[1].model, "gemini-4-hydrogen");

  // 单独覆盖 storyPlannerReview 不影响初稿，且只作用于终审步骤
  await workflow.createDirectorPlanDraft({
    creatorContext,
    planState: { ...createEmptyDirectorPlanState(), premise: "电梯超重谁的锅" },
    enableFinalReview: true,
    modelOverrides: {
      storyPlannerReview: { provider: "Gemini", model: "gemini-4-carbon", thinkingLevel: "low" }
    }
  });
  assert.equal(requests[2].model, "gemini-4-neon");
  assert.equal(requests[3].model, "gemini-4-carbon");
  assert.equal(requests[3].thinkingLevel, "low");

  // 只覆盖 storyPlanner 且未单独覆盖 storyPlannerReview 时，终审跟随 storyPlanner 强模型，不静默降档
  await workflow.createDirectorPlanDraft({
    creatorContext,
    planState: { ...createEmptyDirectorPlanState(), premise: "电梯超重谁的锅" },
    enableFinalReview: true,
    modelOverrides: {
      storyPlanner: { provider: "Gemini", model: "gemini-4-neon", thinkingLevel: "xhigh" }
    }
  });
  assert.equal(requests[4].model, "gemini-4-neon");
  assert.equal(requests[4].thinkingLevel, "xhigh");
  assert.equal(requests[5].model, "gemini-4-neon");
  assert.equal(requests[5].thinkingLevel, "xhigh");
});
