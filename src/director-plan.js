// 故事规划助手（2026-11-29）服务端：契约校验、主角名/字数/锁定台词/创作宇宙补全护栏与演示模式脚本。
// 不签发 Artifact、不建 Durable Task、不碰 Production Lineage；成稿经作者确认回填左侧正文后
// 再走既有的 /api/production/run/story/start。
import {
  DIRECTOR_PLAN_LIMITS,
  DirectorPlanInputError,
  DirectorPlanPatchError,
  applyDirectorPlanPatch,
  normalizeDirectorPlanDraftInput,
  normalizeDirectorPlanTopicsInput,
  normalizeDirectorPlanTurnInput,
  turnAllowsModifyingExistingConfirmed
} from "../public/director-plan-state.js";
import { STORY_SOURCE_TEXT_MAX_CHARS, normalizeStoryText, storyTextLength } from "../public/story-entry.js";
import {
  validateDirectorPlanDraftPolishStrict,
  validateDirectorPlanDraftStrict,
  validateDirectorPlanTopicsStrict,
  validateDirectorPlanTurnStrict
} from "./contracts/contract-validator.js";
import { InputError, OutputContractError, extractFixedCharacterName, normalizeDialogueChars } from "./validation.js";

export const STORY_PLANNER_STAGE = "storyPlanner";
export const STORY_PLANNER_REVIEW_STAGE = "storyPlannerReview";
export const DIRECTOR_PLAN_DRAFT_AUDIT_DIMENSIONS = Object.freeze([
  "首尾闭环与连续性",
  "外貌、物理设定与 OOC 红线",
  "去硬塞老梗与强行道具",
  "黄金开场与收尾节奏",
  "精简台词与视听翻译"
]);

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

export function normalizeDirectorPlanTopicsRequest(input) {
  try {
    return normalizeDirectorPlanTopicsInput(input);
  } catch (error) {
    if (error instanceof DirectorPlanInputError) throw new InputError(error.message, error.details);
    throw error;
  }
}

export function ensureDirectorPlanTurnContract(candidate, { planState, allowModifyExisting = true, decisionSource = "" } = {}) {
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
    merged = applyDirectorPlanPatch(planState, candidate.planPatch, { allowModifyExisting, decisionSource });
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

export function ensureDirectorPlanDraftPolishContract(
  candidate,
  { creatorContext = {}, planState = {}, initialDraft = null } = {}
) {
  const checked = validateDirectorPlanDraftPolishStrict(candidate);
  if (!checked.ok) {
    throw new OutputContractError("故事规划成稿终审不符合格式", checked.diagnostics);
  }
  const details = [];
  const push = (code, path, reason) => details.push({ code, path, reason });
  const { storySoul, creativeEdits, cuts, auditSummary, auditItems, ...baseDraft } = candidate;

  const coreIntent = String(storySoul?.coreIntent || "").trim();
  const signatureMoment = String(storySoul?.signatureMoment || "").trim();
  const normalizedIntent = normalizeDialogueChars(coreIntent);
  if (
    normalizedIntent.length < 10
    || /^(?:表现|展现|体现|突出)?(?:角色|人物|主角|她|他)?的?(?:淘气|可爱|搞笑|反差|萌|沙雕|温馨|日常|幽默)+$/u.test(normalizedIntent)
  ) {
    push(
      "DIRECTOR_PLAN_POLISH_GENERIC_SOUL",
      "/storySoul/coreIntent",
      "storySoul.coreIntent 不能只填「表现人物淘气可爱」等空泛形容词，必须结合本集具体矛盾写清这篇故事主要想表现什么"
    );
  }
  if (normalizeDialogueChars(signatureMoment).length < 6) {
    push(
      "DIRECTOR_PLAN_POLISH_SIGNATURE_MOMENT_TOO_SHORT",
      "/storySoul/signatureMoment",
      "storySoul.signatureMoment 必须写清全片最想让观众记住的一个具体画面动作"
    );
  }

  const normalizedInitialStory = initialDraft?.storyText
    ? normalizeDialogueChars(initialDraft.storyText)
    : "";
  const normalizedCreativeEdits = (creativeEdits || []).map((edit, index) => {
    const beatLabel = edit.beatLabel.trim();
    const beforeAnchor = edit.beforeAnchor.trim();
    const diagnosis = edit.diagnosis.trim();
    const upgradePlan = edit.upgradePlan.trim();
    const expectedEffect = edit.expectedEffect.trim();
    const anchorKey = normalizeDialogueChars(beforeAnchor);
    if (anchorKey.length < 3) {
      push(
        "DIRECTOR_PLAN_POLISH_ANCHOR_TOO_SHORT",
        `/creativeEdits/${index}/beforeAnchor`,
        "creativeEdits.beforeAnchor 必须摘录初稿中被改写的具体原句片段（至少 3 个有效字）"
      );
    } else if (normalizedInitialStory && !normalizedInitialStory.includes(anchorKey)) {
      push(
        "DIRECTOR_PLAN_POLISH_ANCHOR_NOT_FOUND",
        `/creativeEdits/${index}/beforeAnchor`,
        `creativeEdits[${index}].beforeAnchor「${truncate(beforeAnchor, 36)}」在初稿正文中找不到对应原句，请准确摘录初稿原文锚点`
      );
    }
    return { beatLabel, beforeAnchor, diagnosis, upgradePlan, expectedEffect };
  });

  const normalizedCuts = (cuts || []).map((cut) => ({
    target: cut.target.trim(),
    reason: cut.reason.trim()
  }));

  const seenDimensions = new Set();
  const normalizedAuditItems = (auditItems || []).map((item, index) => {
    const dimension = item.dimension.trim();
    if (seenDimensions.has(dimension)) {
      push("DIRECTOR_PLAN_POLISH_DUPLICATE_DIMENSION", `/auditItems/${index}/dimension`, `终审维度重复：「${dimension}」，五个维度必须各出现一次`);
    }
    seenDimensions.add(dimension);
    return {
      dimension,
      status: item.status,
      finding: item.finding.trim(),
      action: item.action.trim()
    };
  });
  const missingDimensions = DIRECTOR_PLAN_DRAFT_AUDIT_DIMENSIONS.filter((dim) => !seenDimensions.has(dim));
  if (missingDimensions.length) {
    push("DIRECTOR_PLAN_POLISH_MISSING_DIMENSION", "/auditItems", `终审清单缺少维度：${missingDimensions.join("、")}`);
  }
  if (details.length) {
    throw new OutputContractError("故事规划成稿终审清单没有通过校验", details);
  }

  const draft = ensureDirectorPlanDraftContract(baseDraft, { creatorContext, planState });
  const hasInitialBaseline = Boolean(initialDraft && typeof initialDraft.storyText === "string" && initialDraft.storyText.trim());
  const storyChanged = hasInitialBaseline
    ? normalizeDialogueChars(draft.storyText) !== normalizedInitialStory
    : true;
  if (hasInitialBaseline && (normalizedCreativeEdits.length > 0 || normalizedCuts.length > 0) && !storyChanged) {
    throw new OutputContractError("故事规划成稿终审未将画面升级落实到正文", [
      {
        code: "DIRECTOR_PLAN_POLISH_EDITS_NOT_APPLIED",
        path: "/storyText",
        reason: "终审列出了 creativeEdits 或 cuts 改进方案，但输出的 storyText 与初稿实质内容完全相同；请把升级演法真正改写进 storyText（或若初稿确实无须改动则清空 creativeEdits 与 cuts）"
      }
    ]);
  }

  const auditRevisedCount = normalizedAuditItems.filter((item) => item.status === "revised").length;
  const creativeChangeCount = normalizedCreativeEdits.length + normalizedCuts.length;
  const revisedCount = hasInitialBaseline && !storyChanged
    ? 0
    : (creativeChangeCount || auditRevisedCount || (hasInitialBaseline && storyChanged ? 1 : 0));
  const reviewOutcome = revisedCount > 0 ? "revised" : "retained";

  return {
    ...draft,
    finalReview: {
      reviewVersion: 2,
      reviewOutcome,
      storySoul: {
        coreIntent,
        signatureMoment
      },
      creativeEdits: normalizedCreativeEdits,
      cuts: normalizedCuts,
      summary: auditSummary.trim(),
      auditItems: DIRECTOR_PLAN_DRAFT_AUDIT_DIMENSIONS.map((dim) => normalizedAuditItems.find((item) => item.dimension === dim)),
      revisedCount
    }
  };
}

export function ensureDirectorPlanTopicsContract(candidate, { excludeTitles = [], expectedCount = null, validEngines = [] } = {}) {
  const checked = validateDirectorPlanTopicsStrict(candidate);
  if (!checked.ok) {
    throw new OutputContractError("故事规划选题列表不符合格式", checked.diagnostics);
  }
  const details = [];
  const push = (code, path, reason) => details.push({ code, path, reason });
  const list = candidate.topics || [];
  if (Number.isInteger(expectedCount) && expectedCount > 0 && list.length !== expectedCount) {
    push("DIRECTOR_PLAN_TOPICS_COUNT_MISMATCH", "/topics", `需要恰好 ${expectedCount} 条选题，当前返回了 ${list.length} 条`);
  }
  const engineById = new Map(
    (Array.isArray(validEngines) ? validEngines : [])
      .filter((e) => e && e.id)
      .map((e) => [String(e.id).trim(), String(e.engineName || e.name || "").trim()])
  );
  const excludedSet = new Set(excludeTitles.map((t) => normalizeTitleKey(t)).filter(Boolean));
  const seenTitles = new Set();
  const normalized = list.map((topic, index) => {
    const title = topic.title.trim();
    const key = normalizeTitleKey(title);
    if (!key) {
      push("DIRECTOR_PLAN_TOPIC_TITLE_EMPTY", `/topics/${index}/title`, "选题标题不能为空");
    } else if (excludedSet.has(key)) {
      push("DIRECTOR_PLAN_TOPIC_DUPLICATES_EXCLUDED", `/topics/${index}/title`, `选题标题「${title}」与已出过的标题重复，请换全新创意`);
    } else if (seenTitles.has(key)) {
      push("DIRECTOR_PLAN_TOPIC_DUPLICATE_TITLE", `/topics/${index}/title`, `同一批选题标题重复：「${title}」`);
    }
    if (key) seenTitles.add(key);

    const cast = [...new Set((topic.cast || []).map((name) => name.trim()).filter(Boolean))];
    if (!cast.length) {
      push("DIRECTOR_PLAN_TOPIC_CAST_EMPTY", `/topics/${index}/cast`, "出镜角色不能为空");
    }
    const rawEngineId = String(topic.engineId || "").trim();
    const matchedEngineName = rawEngineId && engineById.has(rawEngineId) ? engineById.get(rawEngineId) : "";
    const engineId = matchedEngineName ? rawEngineId : (engineById.size === 0 ? rawEngineId : "");
    const engineName = matchedEngineName || (engineId ? String(topic.engineName || "").trim() : "");
    const visualPeakMoment = String(topic.visualPeakMoment || "").trim();
    const delayedColdGag = String(topic.delayedColdGag || "").trim();
    const codaPunch = String(topic.codaPunch || "").trim();
    return {
      id: `T${index + 1}`,
      title,
      tagline: topic.tagline.trim(),
      openingHook: topic.openingHook.trim(),
      coreConflict: topic.coreConflict.trim(),
      escalationSecond: topic.escalationSecond.trim(),
      endingTwist: topic.endingTwist.trim(),
      cast,
      estimatedSeconds: Math.round(topic.estimatedSeconds),
      narrativeMode: topic.narrativeMode,
      ...(engineId ? { engineId } : {}),
      ...(engineName ? { engineName } : {}),
      ...(visualPeakMoment ? { visualPeakMoment } : {}),
      ...(delayedColdGag ? { delayedColdGag } : {}),
      ...(codaPunch ? { codaPunch } : {})
    };
  });

  if (details.length) {
    throw new OutputContractError("故事规划选题列表没有通过校验", details);
  }
  return { topics: normalized };
}

function normalizeTitleKey(value = "") {
  return String(value || "").trim().toLowerCase().replace(/[\s，,。！？!?:：；;「」『』“”"《》()（）\-—…]+/gu, "");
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

export function mockDirectorPlanDraftPolish(initialDraft) {
  return {
    ...initialDraft,
    storySoul: {
      coreIntent: "主角面对突发小麻烦时嘴上冷静克制、行动却第一时间蹲身照料的反差温情。",
      signatureMoment: "主角默默递出道具后原地屏息等待对方反应的静音定格。"
    },
    creativeEdits: [],
    cuts: [],
    auditSummary: "演示模式终审：未调用真实文本模型，已模拟完成导演戏眼提炼与底线复核。",
    auditItems: [
      { dimension: "首尾闭环与连续性", status: "passed", finding: "通过", action: "无须修改" },
      { dimension: "外貌、物理设定与 OOC 红线", status: "passed", finding: "通过", action: "无须修改" },
      { dimension: "去硬塞老梗与强行道具", status: "passed", finding: "通过", action: "无须修改" },
      { dimension: "黄金开场与收尾节奏", status: "passed", finding: "通过", action: "无须修改" },
      { dimension: "精简台词与视听翻译", status: "passed", finding: "通过", action: "无须修改" }
    ]
  };
}

function truncate(text, max) {
  const value = String(text || "").trim();
  return value.length > max ? `${value.slice(0, Math.max(0, max - 1))}…` : value;
}

export function mockDirectorPlanTopics({ creatorContext = {}, direction = "", count = 6, excludeTitles = [] } = {}) {
  const fixedName = extractFixedCharacterName(creatorContext.fixedCharacter) || "小满";
  const partner = "搭档";
  const target = Number(creatorContext.targetDurationSeconds);
  const baseSec = Number.isFinite(target) && target > 0 ? Math.max(25, Math.min(180, Math.round(target))) : 75;
  const focusHint = direction ? `（围绕「${truncate(direction, 18)}」）` : "";
  const templates = [
    {
      title: `${fixedName}：我只是严格按规矩办事！`,
      tagline: `严禁出门后${fixedName}一本正经翻窗溜出去，靠字面漏洞让看守方当场cpu过载`,
      openingHook: `前 4 秒特写${fixedName}正襟危坐点头答应绝不出门，门一锁立刻搬起椅子朝后窗翻出去`,
      coreConflict: `刚翻到半空被抓包，${fixedName}面不改色坚持说自己脚没沾大门门槛，不算违背「不许出门」`,
      escalationSecond: `看守方顺手把窗户也锁死，${fixedName}干脆套着睡袋往阳台花架挪，嘴里还在认真论证「这算室内通风」`,
      endingTwist: `刚得意拍拍手，门后温和声音轻咳一声，前场贴的便利贴精准飞回脸上定格`,
      cast: [fixedName, partner],
      estimatedSeconds: baseSec,
      narrativeMode: "dramatic"
    },
    {
      title: `${fixedName}的秘密体检报告绝对不能看！`,
      tagline: `嘴硬坚称毫无压力却被客观仪器数字逐层打脸的反差闹剧`,
      openingHook: `静音 1 秒后电子屏幕刺眼亮出爆表红字，${fixedName}面无表情按住屏幕说「只是光线问题」`,
      coreConflict: `${fixedName}一边强装镇定把屏幕往身后挡，一边硬说机器年久失修，催着${partner}先站上去对比测试`,
      escalationSecond: `${partner}上秤读数完全正常，${fixedName}再把所有人都请出去独自复测，红字反而闪得更刺眼`,
      endingTwist: `以为总算糊弄过去，随身小物件突然掉出真实票据，全员石化定格`,
      cast: [fixedName, partner],
      estimatedSeconds: Math.min(300, baseSec + 10),
      narrativeMode: "dramatic"
    },
    {
      title: `当${fixedName}试图悄悄抄一次温馨作业`,
      tagline: `偷学隔壁组正常又温情的日常相处方式，落地后全面画风跑偏`,
      openingHook: `先拍 5 秒隔壁组如沐春风的暖心示范，画面一黑切回${fixedName}眼神清澈地准备照做`,
      coreConflict: `照着第一步端来点心和毛毯，却因为动作太严肃、步子太重，把原本柔和的氛围走成查岗现场`,
      escalationSecond: `越想弥补越认真加码，连专业工具都搬了出来，把对面的${partner}吓得缩到沙发最角落`,
      endingTwist: `当事人在误会峰顶反倒意外被某个小细节戳中笑点，留下一个哑口无言的冷笑彩蛋`,
      cast: [fixedName, partner],
      estimatedSeconds: baseSec,
      narrativeMode: "slice_of_life"
    },
    {
      title: `谁往${fixedName}的桌角塞了一颗怪糖果？`,
      tagline: `一颗兜兜转转进了垃圾桶的倒霉物品触发全屋互相甩锅密室排查`,
      openingHook: `高冷长辈咬下一口食物瞬间表情皱成一团，缓缓放下杯子冷声问「谁做的」`,
      coreConflict: `${fixedName}和${partner}立刻开始互相眼神指证，第一轮解释反而把自己藏零食的暗格供了出来`,
      escalationSecond: `为了自证清白，两人越描越黑把上周藏起来的道具全翻了出来，桌上堆成一座铁证小山`,
      endingTwist: `黑屏两秒切回十分钟前实况，真正始作俑者正蹲在角落无辜舔嘴`,
      cast: [fixedName, partner],
      estimatedSeconds: Math.max(30, baseSec - 5),
      narrativeMode: "dramatic"
    },
    {
      title: `${fixedName}：其实我早就料到会这样`,
      tagline: `装成一切尽在掌握的高手却接连撞上小型生活意外的冷幽默片段`,
      openingHook: `帅气推门摆出稳重姿势，脚下恰好踩中滚过来的小道具却硬撑没倒`,
      coreConflict: `嘴上用低沉短句强行解释为「计划内平衡测试」，顺手扶住桌沿却把茶杯震得直打转`,
      escalationSecond: `为了稳住茶杯一路横跨客厅接力托举，姿势越来越离谱，嘴里却始终维持淡定从容`,
      endingTwist: `折腾一圈回到原点，面不改色复读开场同一句台词收尾`,
      cast: [fixedName, partner],
      estimatedSeconds: baseSec,
      narrativeMode: "slice_of_life"
    },
    {
      title: `半夜三点的紧急代号到底是什么？`,
      tagline: `一个离谱谐音口令引发的跨房间传话冤案，把小事脑补成惊天危机`,
      openingHook: `深夜手电筒从下往上照脸，主角眼神严肃压低嗓音问「你带够东西了吗」`,
      coreConflict: `路过的${partner}只听清半句，立刻脑补出惊天阴谋，慌忙把客厅当作战备现场布置起来`,
      escalationSecond: `两人一前一后举着日常物件严阵以待，气氛紧绷到极点时一把拍开客厅大灯`,
      endingTwist: `灯一开原来只是帮着拿一块忘记放进冰箱的点心，众人抱着奇怪装备集体沉默`,
      cast: [fixedName, partner],
      estimatedSeconds: baseSec,
      narrativeMode: "dramatic"
    },
    {
      title: `谁教宠物拿照片刷门禁的？`,
      tagline: `刚装好的高科技人脸门禁，不到十分钟就被家里小家伙靠一张旧照片轻松卡出 Bug`,
      openingHook: `${fixedName}得意站在新门禁前宣布「从此严格按饭点开门」`,
      coreConflict: `小家伙并不硬撞门，而是淡定叼来一张印着${fixedName}正脸的旧摆件怼在摄像头前，门禁欢快播报「识别成功」`,
      escalationSecond: `${fixedName}不信邪把门禁调成高灵敏度，小家伙转头把摆件微微歪斜四十五度再刷一次，门又秒开了`,
      endingTwist: `${fixedName}看着一屋子被刷出来的零食呆立原地，憋出一句「说明它很聪明」`,
      cast: [fixedName, partner],
      estimatedSeconds: Math.max(40, baseSec - 10),
      narrativeMode: "dramatic"
    },
    {
      title: `${partner}：她让我说不是她干的`,
      tagline: `想借单纯搭档去打圆场，结果对方一字不差把串供原话当场抖个干净`,
      openingHook: `${fixedName}塞给${partner}一块小点心，压低声音再三叮嘱「千万别说是我让你来的」`,
      coreConflict: `面对质询，${partner}眨着清澈大眼脱口而出「${fixedName}让我说不是她干的」，说完才后知后觉捂嘴`,
      escalationSecond: `${partner}为了补救又补充一句「而且点心藏在沙发缝的事我也绝对不会提」，顺手指向沙发缝`,
      endingTwist: `门后偷听的${fixedName}慢慢把头缩回墙角，假装无事发生`,
      cast: [fixedName, partner],
      estimatedSeconds: Math.max(40, baseSec - 10),
      narrativeMode: "dramatic"
    }
  ];
  const excluded = new Set(excludeTitles.map((t) => normalizeTitleKey(t)).filter(Boolean));
  const picked = [];
  const remaining = [];
  for (const tpl of templates) {
    if (picked.length >= count) break;
    const candidateTitle = focusHint && picked.length === 0 ? truncate(`${tpl.title}${focusHint}`, 60) : tpl.title;
    if (excluded.has(normalizeTitleKey(candidateTitle)) || excluded.has(normalizeTitleKey(tpl.title))) {
      remaining.push(tpl);
      continue;
    }
    excluded.add(normalizeTitleKey(candidateTitle));
    picked.push({
      id: `T${picked.length + 1}`,
      ...tpl,
      title: candidateTitle,
      tagline: direction && picked.length === 0 ? truncate(`${tpl.tagline}；${direction}`, 160) : tpl.tagline
    });
  }
  let suffixIndex = 1;
  for (const tpl of remaining) {
    if (picked.length >= count) break;
    let title = truncate(`${tpl.title}·新篇${suffixIndex++}`, 60);
    while (excluded.has(normalizeTitleKey(title))) {
      title = truncate(`${tpl.title}·新篇${suffixIndex++}`, 60);
    }
    excluded.add(normalizeTitleKey(title));
    picked.push({
      id: `T${picked.length + 1}`,
      ...tpl,
      title,
      tagline: direction && picked.length === 0 ? truncate(`${tpl.tagline}；${direction}`, 160) : tpl.tagline
    });
  }
  return { topics: picked };
}
