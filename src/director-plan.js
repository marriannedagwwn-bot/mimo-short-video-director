// 故事规划助手（2026-11-29）服务端：契约校验、主角名/字数/锁定台词/创作宇宙补全护栏与演示模式脚本。
// 不签发 Artifact、不建 Durable Task、不碰 Production Lineage；成稿经作者确认回填左侧正文后
// 再走既有的 /api/production/run/story/start。
import {
  DIRECTOR_PLAN_LIMITS,
  DirectorPlanInputError,
  DirectorPlanPatchError,
  applyDirectorPlanPatch,
  normalizeDirectorPlanDraftInput,
  normalizeDirectorPlanTurnInput,
  turnAllowsModifyingExistingConfirmed
} from "../public/director-plan-state.js";
import { STORY_SOURCE_TEXT_MAX_CHARS, normalizeStoryText, storyTextLength } from "../public/story-entry.js";
import {
  validateDirectorPlanDraftStrict,
  validateDirectorPlanTurnStrict
} from "./contracts/contract-validator.js";
import { InputError, OutputContractError, extractFixedCharacterName, normalizeDialogueChars } from "./validation.js";

export const STORY_PLANNER_STAGE = "storyPlanner";

export function normalizeDirectorPlanTurnRequest(input, originalVideos) {
  try {
    return normalizeDirectorPlanTurnInput(input, originalVideos);
  } catch (error) {
    if (error instanceof DirectorPlanInputError) throw new InputError(error.message, error.details);
    throw error;
  }
}

export function normalizeDirectorPlanDraftRequest(input, originalVideos) {
  try {
    return normalizeDirectorPlanDraftInput(input, originalVideos);
  } catch (error) {
    if (error instanceof DirectorPlanInputError) throw new InputError(error.message, error.details);
    throw error;
  }
}

export function ensureDirectorPlanTurnContract(candidate, { planState, allowModifyExisting = true } = {}) {
  const checked = validateDirectorPlanTurnStrict(candidate);
  if (!checked.ok) {
    throw new OutputContractError("故事规划助手的输出不符合格式", checked.diagnostics);
  }
  const details = [];
  const push = (code, path, reason) => details.push({ code, path, reason });

  const questions = candidate.questions || [];
  if (questions.length > DIRECTOR_PLAN_LIMITS.questionsMax) {
    push("DIRECTOR_PLAN_TOO_MANY_QUESTIONS", "/questions", `每轮最多提 ${DIRECTOR_PLAN_LIMITS.questionsMax} 个问题`);
  }
  const seenQuestionIds = new Set();
  questions.forEach((question, qIndex) => {
    const qPath = `/questions/${qIndex}`;
    if (seenQuestionIds.has(question.id)) {
      push("DIRECTOR_PLAN_DUPLICATE_QUESTION_ID", `${qPath}/id`, `题目编号重复：${question.id}`);
    }
    seenQuestionIds.add(question.id);
    const seenOptionIds = new Set();
    const seenOptionLabels = new Set();
    let recommendedCount = 0;
    question.options.forEach((option, oIndex) => {
      const oPath = `${qPath}/options/${oIndex}`;
      if (seenOptionIds.has(option.id)) {
        push("DIRECTOR_PLAN_DUPLICATE_OPTION_ID", `${oPath}/id`, `选项编号重复：${option.id}`);
      }
      seenOptionIds.add(option.id);
      const label = option.label.trim();
      if (seenOptionLabels.has(label)) {
        push("DIRECTOR_PLAN_DUPLICATE_OPTION_LABEL", `${oPath}/label`, `同一题里选项内容重复：${label}`);
      }
      seenOptionLabels.add(label);
      if (option.recommended) recommendedCount += 1;
    });
    if (recommendedCount > 1) {
      push("DIRECTOR_PLAN_MULTIPLE_RECOMMENDED", `${qPath}/options`, "每题至多只能推荐 1 个选项");
    }
  });

  if (details.length) {
    throw new OutputContractError("故事规划助手的询问卡不合规", details);
  }

  let merged;
  try {
    merged = applyDirectorPlanPatch(planState, candidate.planPatch, { allowModifyExisting });
  } catch (error) {
    if (error instanceof DirectorPlanPatchError) {
      throw new OutputContractError(error.message, error.details);
    }
    throw error;
  }

  return {
    reply: candidate.reply.trim(),
    planPatch: candidate.planPatch,
    planState: merged.state,
    diff: merged.diff,
    questions: questions.map((question) => ({
      id: question.id.trim(),
      header: question.header.trim(),
      question: question.question.trim(),
      allowDelegate: Boolean(question.allowDelegate),
      options: question.options.map((option) => ({
        id: option.id.trim(),
        label: option.label.trim(),
        reason: option.reason.trim(),
        recommended: Boolean(option.recommended)
      }))
    })),
    readiness: {
      status: candidate.readiness.status,
      summary: candidate.readiness.summary.trim(),
      missingTopics: candidate.readiness.missingTopics.map((item) => item.trim()).filter(Boolean)
    }
  };
}

export function ensureDirectorPlanDraftContract(candidate, { creatorContext = {}, planState = {} } = {}) {
  const checked = validateDirectorPlanDraftStrict(candidate);
  if (!checked.ok) {
    throw new OutputContractError("故事规划成稿不符合格式", checked.diagnostics);
  }
  const details = [];
  const push = (code, path, reason) => details.push({ code, path, reason });

  const title = candidate.title.trim();
  const storyText = normalizeStoryText(candidate.storyText);
  const suggestedFixedCharacter = String(candidate.suggestedFixedCharacter || "").trim();
  const suggestedVertical = String(candidate.suggestedVertical || "").trim();

  if (!storyText) {
    push("DIRECTOR_PLAN_STORY_EMPTY", "/storyText", "故事正文不能为空");
  } else if (storyTextLength(storyText) > STORY_SOURCE_TEXT_MAX_CHARS) {
    push("DIRECTOR_PLAN_STORY_TOO_LONG", "/storyText", `故事正文超过 ${STORY_SOURCE_TEXT_MAX_CHARS} 字上限（当前 ${storyTextLength(storyText)} 字）`);
  }

  const fixedNameFromContext = extractFixedCharacterName(creatorContext.fixedCharacter);
  if (fixedNameFromContext) {
    if (storyText && !storyText.includes(fixedNameFromContext)) {
      push("DIRECTOR_PLAN_PROTAGONIST_MISSING", "/storyText", `故事正文里没有出现固定主角名「${fixedNameFromContext}」`);
    }
  } else if (!creatorContext.fixedCharacter) {
    if (!suggestedFixedCharacter) {
      push("DIRECTOR_PLAN_SUGGESTED_CHARACTER_MISSING", "/suggestedFixedCharacter", "右侧未填写固定角色时，suggestedFixedCharacter 必须提炼本故事的核心主角设定（第一句为「姓名，……」格式）");
    } else {
      const suggestedName = extractFixedCharacterName(suggestedFixedCharacter);
      if (!suggestedName) {
        push("DIRECTOR_PLAN_SUGGESTED_CHARACTER_MISSING", "/suggestedFixedCharacter", "suggestedFixedCharacter 必须以主角姓名开头（如「小满，……」），以便下游识别主角名");
      } else if (storyText && !storyText.includes(suggestedName)) {
        push("DIRECTOR_PLAN_PROTAGONIST_MISSING", "/storyText", `故事正文里没有出现提炼出的主角名「${suggestedName}」`);
      }
    }
  }

  if (!creatorContext.vertical && !suggestedVertical) {
    push("DIRECTOR_PLAN_SUGGESTED_VERTICAL_MISSING", "/suggestedVertical", "右侧未填写垂直赛道时，suggestedVertical 必须概括适合本故事的账号垂直赛道");
  }

  const normalizedStory = normalizeDialogueChars(storyText);
  for (let i = 0; i < (planState.lockedDialogue || []).length; i += 1) {
    const line = String(planState.lockedDialogue[i] || "").trim();
    const normalizedLine = normalizeDialogueChars(line);
    if (normalizedLine && !normalizedStory.includes(normalizedLine)) {
      push("DIRECTOR_PLAN_LOCKED_DIALOGUE_MISSING", "/storyText", `正文中缺少作者要求保留的关键台词：「${line}」`);
    }
  }

  if (details.length) {
    throw new OutputContractError("故事规划成稿没有通过校验", details);
  }

  return {
    title,
    storyText,
    estimatedSeconds: Math.round(candidate.estimatedSeconds),
    suggestedFixedCharacter,
    suggestedVertical,
    dialogueLines: (candidate.dialogueLines || []).map((item) => ({
      speaker: item.speaker.trim(),
      line: item.line.trim()
    })),
    aiFilledDetails: (candidate.aiFilledDetails || []).map((item) => item.trim()).filter(Boolean),
    notes: (candidate.notes || []).map((item) => item.trim()).filter(Boolean)
  };
}

export function buildDirectorPlanProviderFrames(media = [], { provider = "" } = {}) {
  const list = Array.isArray(media) ? media : [];
  const frames = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    if (item.kind === "image" && item.dataUrl) {
      frames.push({
        label: `【${item.label}】${item.name || "参考图片"}`,
        dataUrl: item.dataUrl
      });
      continue;
    }
    if (item.kind === "video") {
      if (provider === "Gemini") {
        if (!item.originalVideo && !item.videoDataUrl) {
          throw new InputError(`${item.label} 缺少原视频，请刷新后重新拖入视频。`);
        }
        const dur = item.durationSeconds ? `，时长 ${item.durationSeconds} 秒` : "";
        frames.push({
          label: `【${item.label}】${item.name || "参考视频"}${dur}（原生视频）`,
          ...(item.originalVideo?.fileUri ? item.originalVideo
            : item.originalVideo ? { originalVideo: item.originalVideo } : { dataUrl: item.videoDataUrl })
        });
        continue;
      }
      if (item.originalVideo || !item.frames?.length) {
        throw new InputError(`${item.label} 需要按当前故事规划模型重新发送。`);
      }
      const videoFrames = Array.isArray(item.frames) ? item.frames : [];
      videoFrames.forEach((frame, idx) => {
        if (!frame?.dataUrl) return;
        const ts = Number.isFinite(Number(frame.timestamp)) ? `（${Number(frame.timestamp)}s）` : "";
        frames.push({
          label: `【${item.label} · 帧 ${idx + 1}/${videoFrames.length}${ts}】${item.name || "参考视频"}`,
          dataUrl: frame.dataUrl
        });
      });
    }
  }
  return frames;
}

export function mockDirectorPlanTurn(input) {
  const { creatorContext, planState, userInput, media = [] } = input;
  const fixedName = extractFixedCharacterName(creatorContext.fixedCharacter) || "小满";
  const allowModifyExisting = turnAllowsModifyingExistingConfirmed(userInput);
  const freeText = String(userInput.freeText || "").trim();
  const answers = userInput.answers || [];
  const hasExistingPlan = Boolean(planState.premise || planState.confirmed.length);
  const mediaLabels = media.map((m) => m.label).filter(Boolean).join("、");

  if (!hasExistingPlan) {
    const idea = freeText || (mediaLabels ? `结合上传素材（${mediaLabels}）展开故事` : "主角遇到一件突发小事");
    const mediaNote = mediaLabels ? `；本轮附有${mediaLabels}（演示模式仅显示素材编号）` : "";
    return {
      reply: `演示模式已记住你的起点：「${truncate(idea, 40)}」${mediaNote}，并按剧情事件节奏推演。接下来先定两个最关键的走向分叉：`,
      planPatch: {
        addConfirmed: [{ topic: freeText ? "故事起点" : "参考素材", statement: truncate(idea, 120) }],
        updateConfirmed: [],
        removeConfirmed: [],
        addDelegated: [],
        setWorkingTitle: `${fixedName}的新故事（暂定）`,
        setNarrativeMode: "dramatic",
        setPremise: `${fixedName}围绕「${truncate(idea, 80)}」展开行动并做出关键选择。`,
        setOpeningPremises: [`${fixedName}此刻身处故事起点，尚未料到后面的意外转折`],
        setLockedDialogue: [],
        setOpenTopics: ["核心阻力", "结尾落点"],
        setBeatPreview: [
          { order: 1, label: "开场钩子", summary: truncate(idea, 80), status: "confirmed", approxSeconds: 10 },
          { order: 2, label: "核心阻力", summary: "待作者定", status: "open", approxSeconds: 14 },
          { order: 3, label: "破局动作", summary: "待定", status: "proposed", approxSeconds: 12 },
          { order: 4, label: "结尾落点", summary: "待作者定", status: "open", approxSeconds: 8 }
        ]
      },
      questions: [
        {
          id: "Q1",
          header: "核心阻力",
          question: `${fixedName}往前推进时，最先卡在哪里？`,
          allowDelegate: true,
          options: [
            { id: "A", label: "对方误会并躲开，越解释越乱", reason: "人物反应直观好拍，能拉出反差喜感", recommended: true },
            { id: "B", label: "环境突发小状况，原计划当场失效", reason: "节奏紧凑，逼出主角临时应变", recommended: false }
          ]
        },
        {
          id: "Q2",
          header: "结尾落点",
          question: "事情解决后，你想要哪一种收尾？",
          allowDelegate: true,
          options: [
            { id: "A", label: "轻巧回扣开场物件，会心一笑", reason: "余韵干脆，不显得说教", recommended: true },
            { id: "B", label: "刚想煽情立刻来个小反转破功", reason: "短视频完播率高，反差强烈", recommended: false }
          ]
        }
      ],
      readiness: {
        status: "gathering",
        summary: "已确立起点与主角，还差核心阻力与结尾落点。",
        missingTopics: ["核心阻力", "结尾落点"]
      }
    };
  }

  const addConfirmed = [];
  const addDelegated = [];
  const updateConfirmed = [];
  for (const answer of answers) {
    if (answer.choiceType === "option") {
      addConfirmed.push({ topic: answer.header, statement: answer.selectedLabel });
    } else if (answer.choiceType === "custom") {
      addConfirmed.push({ topic: answer.header, statement: answer.text });
    } else if (answer.choiceType === "delegate") {
      addDelegated.push({ topic: answer.header, scope: `由 AI 按「${answer.question}」自主发挥` });
    }
  }
  if (freeText) {
    if (allowModifyExisting && planState.confirmed.length && /改|换|不要|别/u.test(freeText)) {
      const target = planState.confirmed[0];
      updateConfirmed.push({
        id: target.id,
        topic: target.topic,
        statement: truncate(freeText, 120),
        reasonFromAuthor: truncate(freeText, 120)
      });
    } else {
      addConfirmed.push({ topic: "作者补充", statement: truncate(freeText, 120) });
    }
  } else if (!answers.length && mediaLabels) {
    addConfirmed.push({ topic: "参考素材", statement: `补充参考：${mediaLabels}` });
  }

  const explicitTarget = Number(creatorContext.targetDurationSeconds);
  const hasExplicitTarget = Number.isFinite(explicitTarget) && explicitTarget > 0;
  const beats = hasExplicitTarget
    ? [Math.round(explicitTarget * 0.2), Math.round(explicitTarget * 0.3), Math.round(explicitTarget * 0.3), Math.max(6, explicitTarget - Math.round(explicitTarget * 0.8))]
    : [10, 14, 14, 10];
  return {
    reply: "演示模式已把你的新决定写进策划单，主干脉络已经齐备；你可以继续微调，也可以直接生成完整故事成稿。",
    planPatch: {
      addConfirmed,
      updateConfirmed,
      removeConfirmed: [],
      addDelegated,
      setWorkingTitle: "",
      setNarrativeMode: planState.narrativeMode || "dramatic",
      setPremise: "",
      setOpeningPremises: [],
      setLockedDialogue: [],
      setOpenTopics: [],
      setBeatPreview: [
        { order: 1, label: "开场钩子", summary: planState.premise || "故事开场", status: "confirmed", approxSeconds: beats[0] },
        { order: 2, label: "阻力升级", summary: addConfirmed[0]?.statement || "突发阻碍显现", status: "confirmed", approxSeconds: beats[1] },
        { order: 3, label: "破局行动", summary: `${fixedName}当场想出直观办法化解`, status: addDelegated.length ? "delegated" : "proposed", approxSeconds: beats[2] },
        { order: 4, label: "结尾落点", summary: "轻巧收尾并回扣前面细节", status: "confirmed", approxSeconds: beats[3] }
      ]
    },
    questions: [],
    readiness: {
      status: "ready_for_draft",
      summary: "主干已齐，可以直接生成完整故事成稿。",
      missingTopics: []
    }
  };
}

export function mockDirectorPlanDraft(input) {
  const { creatorContext, planState, existingDraft, revisionInstruction, media = [] } = input;
  const fixedName = extractFixedCharacterName(creatorContext.fixedCharacter) || "小满";
  const explicitTarget = Number(creatorContext.targetDurationSeconds);
  const sceneTimes = Number.isFinite(explicitTarget) && explicitTarget > 0
    ? [Math.round(explicitTarget * 0.25), Math.round(explicitTarget * 0.7), Math.round(explicitTarget)]
    : [12, 32, 48];
  const estimatedSeconds = sceneTimes[2];
  const title = existingDraft?.title || planState.workingTitle || `${fixedName}的故事`;
  const locked = planState.lockedDialogue || [];
  const firstLine = locked[0] || "先别慌，看我这招。";
  const summaryLines = planState.confirmed.map((item) => item.statement).join("；") || planState.premise || "主角遇到一件意想不到的小事。";
  const revisionTag = revisionInstruction ? `\n\n> ${fixedName}：按刚才说的改好了！` : "";
  const extraLocked = locked.slice(1).map((line) => `\n\n> ${fixedName}：${line}`).join("");

  const storyText = [
    `**1　外　街角花坛边　傍晚　（0–${sceneTimes[0]} 秒）**\n\n${fixedName}拎着随身包停下脚步，注意到眼前的状况（${truncate(summaryLines, 80)}）。\n\n> ${fixedName}：${firstLine}`,
    `**2　外　街角长椅旁　傍晚　（${sceneTimes[0]}–${sceneTimes[1]} 秒）**\n\n原打算没能一次奏效，${fixedName}蹲下身换了个直观又带点笨拙的办法重新尝试，气氛瞬间紧张又带喜感。`,
    `**3　外　街角路灯下　傍晚　（${sceneTimes[1]}–${sceneTimes[2]} 秒）**\n\n办法意外奏效，风波化解。${fixedName}看着结果眼睛睁圆，嘴角带一点笑意，收好东西继续往前走。${extraLocked}${revisionTag}`
  ].join("\n\n");

  const dialogueLines = [
    { speaker: fixedName, line: firstLine },
    ...locked.slice(1).map((line) => ({ speaker: fixedName, line })),
    ...(revisionInstruction ? [{ speaker: fixedName, line: "按刚才说的改好了！" }] : [])
  ];

  return {
    title: truncate(title, 80),
    storyText,
    estimatedSeconds,
    suggestedFixedCharacter: creatorContext.fixedCharacter
      ? ""
      : `${fixedName}，性格热心又带着一点认真笨拙的普通少年，遇到突发状况会第一时间自己想办法。`,
    suggestedVertical: creatorContext.vertical
      ? ""
      : "治愈系日常反差短片，面向喜欢轻松生活流与小动物互动的观众",
    dialogueLines,
    aiFilledDetails: [
      ...(media.length ? [`本次规划附有${media.map((m) => m.label).join("、")}（演示模式仅显示素材编号）`] : []),
      "演示模式补全了街角花坛与路灯下的场景过渡",
      "演示模式补出了主角蹲身尝试的肢体节奏"
    ],
    notes: ["演示模式生成：未调用真实文本模型。采纳填入左侧后可按原文拆出可翻拍镜头。"]
  };
}

function truncate(text, max) {
  const value = String(text || "").trim();
  return value.length > max ? `${value.slice(0, Math.max(0, max - 1))}…` : value;
}
