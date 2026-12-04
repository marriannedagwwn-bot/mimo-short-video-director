// 故事规划助手（2026-11-29）的纯状态控制器：管理渐进对话、询问卡作答暂存、
// 策划单状态、成稿审阅与累计用量。零 DOM 依赖，不写任何浏览器存储。
import {
  DIRECTOR_PLAN_LIMITS,
  DIRECTOR_PLAN_MEDIA_LIMITS,
  createEmptyDirectorPlanState
} from "./director-plan-state.js";
import { formatStageUsageSuffix } from "./token-usage-format.js";

export function createDirectorPlanController({ maxMessages = 120 } = {}) {
  let sequence = 0;
  let messages = [];
  let planState = createEmptyDirectorPlanState();
  let draft = null;
  let viewMode = "plan";
  let pendingKind = "";
  let activeQuestions = null;
  let usageTotal = emptyUsage();
  let mediaAssets = [];
  let stagedMedia = [];
  let imageSeq = 0;
  let videoSeq = 0;

  function push(message) {
    const entry = { id: `plan-msg-${++sequence}`, ...message };
    messages.push(entry);
    if (messages.length > maxMessages) messages.splice(0, messages.length - maxMessages);
    return entry;
  }

  function closePendingQuestionCard(state, answerPreview = "") {
    if (!activeQuestions) return;
    const msg = messages.find((item) => item.id === activeQuestions.messageId);
    if (msg && msg.questionCardState === "pending") {
      msg.questionCardState = state;
      if (answerPreview) msg.answerPreview = answerPreview;
    }
    activeQuestions = null;
  }

  function accumulateUsage(usage) {
    if (!usage || typeof usage !== "object") return;
    usageTotal.calls += Math.max(0, Math.floor(Number(usage.calls) || 0));
    usageTotal.promptTokens += Math.max(0, Math.floor(Number(usage.promptTokens) || 0));
    usageTotal.completionTokens += Math.max(0, Math.floor(Number(usage.completionTokens) || 0));
    usageTotal.totalTokens += Math.max(0, Math.floor(Number(usage.totalTokens) || 0));
    const cost = Number(usage.estimatedCostCny);
    if (Number.isFinite(cost) && cost > 0) {
      usageTotal.estimatedCostCny += cost;
      usageTotal.hasCost = true;
    }
  }

  return {
    get messages() { return messages; },
    get planState() { return planState; },
    get draft() { return draft; },
    get viewMode() { return viewMode; },
    get pendingKind() { return pendingKind; },
    get activeQuestions() { return activeQuestions; },
    get usageTotal() { return { ...usageTotal }; },
    get mediaAssets() { return mediaAssets; },
    get stagedMedia() { return stagedMedia; },

    reset() {
      messages = [];
      planState = createEmptyDirectorPlanState();
      draft = null;
      viewMode = "plan";
      pendingKind = "";
      activeQuestions = null;
      usageTotal = emptyUsage();
      mediaAssets = [];
      stagedMedia = [];
      imageSeq = 0;
      videoSeq = 0;
    },

    allocateMediaSlot(kind) {
      const combined = [...mediaAssets, ...stagedMedia];
      if (combined.length >= DIRECTOR_PLAN_MEDIA_LIMITS.maxTotal) {
        throw new Error(`最多只能保留 ${DIRECTOR_PLAN_MEDIA_LIMITS.maxTotal} 个参考素材，请先删掉不用的再上传`);
      }
      if (kind === "image") {
        const imageCount = combined.filter((item) => item.kind === "image").length;
        if (imageCount >= DIRECTOR_PLAN_MEDIA_LIMITS.maxImages) {
          throw new Error(`参考图片最多 ${DIRECTOR_PLAN_MEDIA_LIMITS.maxImages} 张`);
        }
        const seq = ++imageSeq;
        return { id: `img-${seq}`, label: `图 ${seq}` };
      }
      if (kind === "video") {
        const videoCount = combined.filter((item) => item.kind === "video").length;
        if (videoCount >= DIRECTOR_PLAN_MEDIA_LIMITS.maxVideos) {
          throw new Error(`参考视频最多 ${DIRECTOR_PLAN_MEDIA_LIMITS.maxVideos} 个`);
        }
        const seq = ++videoSeq;
        return { id: `vid-${seq}`, label: `视频 ${seq}` };
      }
      throw new Error("未知素材类型");
    },

    stageMedia(asset) {
      if (!asset || typeof asset !== "object") return null;
      const next = [...mediaAssets, ...stagedMedia, asset];
      if (totalMediaPayloadChars(next) > DIRECTOR_PLAN_MEDIA_LIMITS.maxTotalPayloadChars) {
        throw new Error("参考素材总体积超过上限，请减少数量或先移除旧素材");
      }
      stagedMedia = [...stagedMedia, asset];
      return asset;
    },

    unstageMedia(id) {
      if (pendingKind) return false;
      const target = stagedMedia.find((item) => item.id === id);
      if (!target) return false;
      stagedMedia = stagedMedia.filter((item) => item.id !== id);
      if (target.kind === "image" && id === `img-${imageSeq}` && !mediaAssets.some((item) => item.id === id)) {
        imageSeq = Math.max(0, imageSeq - 1);
      } else if (target.kind === "video" && id === `vid-${videoSeq}` && !mediaAssets.some((item) => item.id === id)) {
        videoSeq = Math.max(0, videoSeq - 1);
      }
      return true;
    },

    removeMediaAsset(id) {
      if (pendingKind) return false;
      const before = mediaAssets.length;
      mediaAssets = mediaAssets.filter((item) => item.id !== id);
      return mediaAssets.length !== before;
    },

    findMediaById(id) {
      return stagedMedia.find((item) => item.id === id)
        || mediaAssets.find((item) => item.id === id)
        || null;
    },

    setViewMode(mode) {
      if (mode === "draft" && !draft) return false;
      viewMode = mode === "draft" ? "draft" : "plan";
      return true;
    },

    setActiveQuestionIndex(index) {
      if (!activeQuestions) return;
      const total = activeQuestions.questions.length;
      if (!total) return;
      activeQuestions.activeIndex = Math.max(0, Math.min(total - 1, Number(index) || 0));
    },

    setQuestionChoice(questionId, choice) {
      if (!activeQuestions) return;
      const q = activeQuestions.questions.find((item) => item.id === questionId);
      if (!q) return;
      activeQuestions.selections[questionId] = {
        questionId: q.id,
        header: q.header,
        question: q.question,
        choiceType: choice.choiceType,
        selectedOptionId: choice.selectedOptionId || "",
        selectedLabel: choice.selectedLabel || "",
        text: choice.text || ""
      };
    },

    skipActiveQuestions() {
      if (!activeQuestions || pendingKind) return false;
      closePendingQuestionCard("skipped", "暂跳过本轮问题");
      return true;
    },

    collectActiveAnswers() {
      if (!activeQuestions) return [];
      return activeQuestions.questions
        .map((q) => activeQuestions.selections[q.id])
        .filter(Boolean);
    },

    removePlanItem(kind, identifier) {
      if (pendingKind) return false;
      if (kind === "confirmed") {
        planState = { ...planState, confirmed: planState.confirmed.filter((item) => item.id !== identifier) };
        return true;
      }
      if (kind === "delegated") {
        planState = { ...planState, delegated: planState.delegated.filter((item) => item.id !== identifier) };
        return true;
      }
      if (kind === "openingPremise") {
        planState = { ...planState, openingPremises: planState.openingPremises.filter((_, idx) => idx !== Number(identifier)) };
        return true;
      }
      if (kind === "lockedDialogue") {
        planState = { ...planState, lockedDialogue: planState.lockedDialogue.filter((_, idx) => idx !== Number(identifier)) };
        return true;
      }
      return false;
    },

    beginTurn({ freeText = "", useActiveAnswers = true } = {}, creatorContext = {}) {
      if (pendingKind) return null;
      const text = String(freeText || "").trim();
      const answers = useActiveAnswers ? this.collectActiveAnswers() : [];
      if (!text && !answers.length && !stagedMedia.length) return null;

      const history = messages
        .filter((entry) => entry.role === "user" || entry.role === "agent")
        .slice(-DIRECTOR_PLAN_LIMITS.historyEntries)
        .map((entry) => ({
          role: entry.role,
          text: truncate(
            [entry.attachments?.length ? `[附件：${entry.attachments.map(a => a.label).join("、")}]` : "", entry.text].filter(Boolean).join(" "),
            DIRECTOR_PLAN_LIMITS.historyChars
          )
        }))
        .filter((entry) => entry.text.trim());

      const answerSummary = answers.map((answer) => {
        if (answer.choiceType === "option") return `${answer.header}：${answer.selectedLabel}`;
        if (answer.choiceType === "custom") return `${answer.header}：${answer.text}`;
        if (answer.choiceType === "delegate") return `${answer.header}：交给 AI 定`;
        return `${answer.header}：跳过`;
      }).join(" · ");

      if (activeQuestions) {
        if (answers.length) closePendingQuestionCard("answered", answerSummary);
        else closePendingQuestionCard("superseded", "已改用你的新想法");
      }

      const attachments = stagedMedia.map((item) => ({
        id: item.id,
        kind: item.kind,
        label: item.label,
        name: item.name || "",
        ...(item.durationSeconds ? { durationSeconds: item.durationSeconds } : {})
      }));
      const references = [...mediaAssets, ...stagedMedia];

      const displayText = [text, answerSummary && !text ? answerSummary : answerSummary ? `（附选择：${answerSummary}）` : ""]
        .filter(Boolean)
        .join("\n");

      push({
        role: "user",
        text: truncate(displayText, DIRECTOR_PLAN_LIMITS.freeTextChars),
        ...(attachments.length ? { attachments } : {})
      });
      pendingKind = "turn";
      viewMode = "plan";

      return {
        creatorContext,
        planState: structuredClone(planState),
        history,
        userInput: {
          freeText: truncate(text, DIRECTOR_PLAN_LIMITS.freeTextChars),
          ...(attachments.length ? { attachmentIds: attachments.map(a => a.id) } : {}),
          answers
        },
        ...(references.length ? { media: serializeMediaForApi(references) } : {})
      };
    },

    finishTurn({ planTurn, usage = null } = {}) {
      mediaAssets = [...mediaAssets, ...stagedMedia];
      stagedMedia = [];
      pendingKind = "";
      accumulateUsage(usage);
      if (planTurn?.planState) planState = planTurn.planState;
      const questions = Array.isArray(planTurn?.questions) ? planTurn.questions : [];
      const entry = push({
        role: "agent",
        text: planTurn?.reply || "",
        libraryRefs: planTurn?.libraryRefs,
        memeCandidateCount: planTurn?.memeCandidateCount,
        meta: usageText(usage, "本轮"),
        questions,
        questionCardState: questions.length ? "pending" : "",
        answerPreview: "",
        readiness: planTurn?.readiness || null
      });
      if (questions.length) {
        activeQuestions = {
          messageId: entry.id,
          activeIndex: 0,
          questions,
          selections: {}
        };
      }
      return entry;
    },

    failTurn(error, usage = null) {
      pendingKind = "";
      accumulateUsage(usage);
      return push({
        role: "error",
        text: `故事规划这一轮没有完成：${error?.message || "未知原因"}。你可以修改刚才的话再试。`,
        meta: usageText(usage, "失败前")
      });
    },

    beginDraft({ draftFormat = "sceneScript", revisionInstruction = "" } = {}, creatorContext = {}) {
      if (pendingKind) return null;
      const instruction = String(revisionInstruction || "").trim();
      if (!planState.premise && !planState.confirmed.length && !draft) return null;
      pendingKind = "draft";
      const payload = {
        creatorContext,
        planState: structuredClone(planState),
        draftFormat,
        ...(mediaAssets.length ? { media: serializeMediaForApi(mediaAssets) } : {})
      };
      if (draft && instruction) {
        payload.existingDraft = {
          title: draft.title || "",
          storyText: draft.storyText || ""
        };
        payload.revisionInstruction = truncate(instruction, DIRECTOR_PLAN_LIMITS.revisionInstructionChars);
      }
      return payload;
    },

    finishDraft({ draft: nextDraft, usage = null } = {}) {
      pendingKind = "";
      accumulateUsage(usage);
      if (nextDraft) {
        draft = {
          ...nextDraft,
          editedLocally: false
        };
        viewMode = "draft";
      }
      return draft;
    },

    failDraft(error, usage = null) {
      pendingKind = "";
      accumulateUsage(usage);
      return push({
        role: "error",
        text: `生成完整故事成稿失败：${error?.message || "未知原因"}。你可以检查策划单后再试。`,
        meta: usageText(usage, "失败前")
      });
    },

    updateDraftLocal({ title, storyText, suggestedFixedCharacter, suggestedVertical }) {
      if (!draft) return;
      draft = {
        ...draft,
        ...(typeof title === "string" ? { title } : {}),
        ...(typeof storyText === "string" ? { storyText } : {}),
        ...(typeof suggestedFixedCharacter === "string" ? { suggestedFixedCharacter } : {}),
        ...(typeof suggestedVertical === "string" ? { suggestedVertical } : {}),
        editedLocally: true
      };
    }
  };
}

function emptyUsage() {
  return { calls: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0, estimatedCostCny: 0, hasCost: false };
}

function usageText(usage, label) {
  if (!usage) return "";
  const suffix = formatStageUsageSuffix(usage, { label: `${label}用了` });
  const cached = usage.cachedTokens ? ` · 缓存命中 ${usage.cachedTokens.toLocaleString("zh-CN")} tokens` : "";
  return suffix.replace(/^ · /u, "") + cached;
}

function serializeMediaForApi(items) {
  return items.map((item) => {
    if (item.kind === "image") {
      return {
        id: item.id,
        kind: "image",
        label: item.label,
        ...(item.name ? { name: item.name } : {}),
        dataUrl: item.dataUrl
      };
    }
    return {
      id: item.id,
      kind: "video",
      label: item.label,
      ...(item.name ? { name: item.name } : {}),
      ...(item.durationSeconds ? { durationSeconds: item.durationSeconds } : {}),
      frames: (item.frames || []).map((frame) => ({
        timestamp: frame.timestamp ?? 0,
        dataUrl: frame.dataUrl
      })),
      ...(item.thumbnailDataUrl ? { thumbnailDataUrl: item.thumbnailDataUrl } : {}),
      ...(item.videoDataUrl ? { videoDataUrl: item.videoDataUrl } : {})
    };
  });
}

function totalMediaPayloadChars(items) {
  let total = 0;
  for (const item of items) {
    if (item?.kind === "image") total += String(item.dataUrl || "").length;
    else if (item?.kind === "video") {
      for (const frame of item.frames || []) total += String(frame?.dataUrl || "").length;
      if (item.thumbnailDataUrl) total += String(item.thumbnailDataUrl).length;
      if (item.videoDataUrl) total += String(item.videoDataUrl).length;
    }
  }
  return total;
}

function truncate(text, max) {
  const value = String(text || "");
  return value.length > max ? `${value.slice(0, Math.max(0, max - 1))}…` : value;
}
