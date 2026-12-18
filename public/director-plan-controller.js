// 故事规划助手（2026-11-29）的纯状态控制器：管理渐进对话、询问卡作答暂存、
// 策划单状态、成稿审阅与累计用量。零 DOM 依赖，不写任何浏览器存储。
import {
  DIRECTOR_PLAN_LIMITS,
  DIRECTOR_PLAN_MEDIA_LIMITS,
  DIRECTOR_PLAN_TOPICS_LIMITS,
  buildPlanStateFromTopic,
  createEmptyDirectorPlanState
} from "./director-plan-state.js";
import { formatStageUsageSuffix } from "./token-usage-format.js";

function formatDirectorPlanErrorReason(error) {
  const base = String(error?.message || "").trim() || "未知原因";
  const rawDetails = Array.isArray(error?.details) ? error.details : [];
  if (!rawDetails.length) return base;
  let maxAttempt = 0;
  for (const item of rawDetails) {
    const att = Number(item?.metadata?.attempt || item?.attempt || 0);
    if (Number.isFinite(att) && att > maxAttempt) maxAttempt = att;
  }
  const latestDetails = maxAttempt > 0
    ? rawDetails.filter((item) => Number(item?.metadata?.attempt || item?.attempt || 0) === maxAttempt)
    : rawDetails;
  const extraReasons = [];
  for (const item of latestDetails) {
    const text = String(item?.message || item?.reason || "").trim();
    if (!text || base.includes(text) || extraReasons.includes(text)) continue;
    extraReasons.push(text);
    if (extraReasons.length >= 3) break;
  }
  return extraReasons.length ? `${base}（${extraReasons.join("；")}）` : base;
}

export function createDirectorPlanController({ maxMessages = 120, enableFinalReview = false } = {}) {
  let sequence = 0;
  let messages = [];
  let planState = createEmptyDirectorPlanState();
  let draft = null;
  let draftVersion = "polished";
  let draftViewMode = "read";
  let draftSideTab = "";
  let draftQuotes = [];
  let draftQuoteSeq = 0;
  let finalReviewEnabled = Boolean(enableFinalReview);
  let viewMode = "plan";
  let pendingKind = "";
  let activeQuestions = null;
  let usageTotal = emptyUsage();
  let mediaAssets = [];
  let stagedMedia = [];
  let imageSeq = 0;
  let videoSeq = 0;
  let adoptedTopicRef = null;

  function normalizeTopicRef(ref, list = messages) {
    if (!ref || typeof ref !== "object") return null;
    const messageId = String(ref.messageId || "").trim();
    const topicId = String(ref.topicId || "").trim();
    if (!messageId || !topicId) return null;
    const msg = list.find((item) => item.id === messageId);
    if (!msg?.topics?.some((t) => t.id === topicId)) return null;
    return { messageId, topicId };
  }

  function inferLegacyAdoptedTopicRef(list, state) {
    const hasPlan = Boolean(
      state?.premise
      || state?.workingTitle
      || (Array.isArray(state?.confirmed) && state.confirmed.length)
      || (Array.isArray(state?.beatPreview) && state.beatPreview.length)
    );
    if (!hasPlan) return null;
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const msg = list[i];
      const pickedId = String(msg?.pickedTopicId || "").trim();
      if (pickedId && Array.isArray(msg.topics) && msg.topics.some((t) => t.id === pickedId)) {
        return { messageId: msg.id, topicId: pickedId };
      }
    }
    return null;
  }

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
    get draftVersion() { return draftVersion; },
    get draftViewMode() { return draftViewMode; },
    get draftSideTab() { return draftSideTab; },
    get draftQuotes() { return draftQuotes; },
    get finalReviewEnabled() { return finalReviewEnabled; },
    get viewMode() { return viewMode; },
    get pendingKind() { return pendingKind; },
    get activeQuestions() { return activeQuestions; },
    get usageTotal() { return { ...usageTotal }; },
    get mediaAssets() { return mediaAssets; },
    get stagedMedia() { return stagedMedia; },
    get adoptedTopicRef() { return adoptedTopicRef ? { ...adoptedTopicRef } : null; },
    isTopicAdopted(messageId, topicId) {
      return Boolean(
        adoptedTopicRef
        && adoptedTopicRef.messageId === String(messageId || "")
        && adoptedTopicRef.topicId === String(topicId || "")
      );
    },
    get hasContent() {
      return Boolean(
        messages.length
        || (draft && String(draft.storyText || "").trim())
        || planState.workingTitle
        || planState.premise
        || planState.confirmed.length
        || planState.beatPreview.length
      );
    },

    exportSnapshot() {
      return {
        sequence,
        messages: structuredClone(messages),
        planState: structuredClone(planState),
        draft: draft ? structuredClone(draft) : null,
        draftVersion,
        finalReviewEnabled,
        viewMode: viewMode === "draft" && draft ? "draft" : "plan",
        activeQuestions: activeQuestions ? structuredClone(activeQuestions) : null,
        usageTotal: { ...usageTotal },
        mediaAssets: mediaAssets.map(serializeMediaForSnapshot),
        imageSeq,
        videoSeq,
        ...(adoptedTopicRef ? { adoptedTopicRef: { ...adoptedTopicRef } } : {})
      };
    },

    loadSnapshot(snapshot, { viewMode: overrideViewMode } = {}) {
      const src = snapshot && typeof snapshot === "object" ? snapshot : {};
      messages = Array.isArray(src.messages) ? structuredClone(src.messages).slice(-maxMessages) : [];
      const maxMsgSeq = messages.reduce((acc, item) => {
        const m = /^plan-msg-(\d+)$/u.exec(String(item?.id || ""));
        return m ? Math.max(acc, Number(m[1])) : acc;
      }, 0);
      sequence = Math.max(maxMsgSeq, Math.floor(Number(src.sequence) || 0));
      planState = src.planState && typeof src.planState === "object"
        ? { ...createEmptyDirectorPlanState(), ...structuredClone(src.planState) }
        : createEmptyDirectorPlanState();
      draft = src.draft && typeof src.draft === "object" ? structuredClone(src.draft) : null;
      draftVersion = src.draftVersion === "initial" && draft?.initialDraft ? "initial" : "polished";
      draftViewMode = "read";
      draftSideTab = "";
      draftQuotes = [];
      draftQuoteSeq = 0;
      if (typeof src.finalReviewEnabled === "boolean") {
        finalReviewEnabled = src.finalReviewEnabled;
      }
      const nextMode = overrideViewMode !== undefined ? overrideViewMode : src.viewMode;
      viewMode = nextMode === "draft" && draft ? "draft" : "plan";
      pendingKind = "";
      activeQuestions = src.activeQuestions && typeof src.activeQuestions === "object"
        && messages.some((m) => m.id === src.activeQuestions.messageId && m.questionCardState === "pending")
        ? structuredClone(src.activeQuestions)
        : null;
      usageTotal = normalizeUsage(src.usageTotal);
      mediaAssets = Array.isArray(src.mediaAssets) ? structuredClone(src.mediaAssets) : [];
      stagedMedia = [];
      const maxImgSeq = mediaAssets.reduce((acc, item) => {
        const m = /^img-(\d+)$/u.exec(String(item?.id || ""));
        return m ? Math.max(acc, Number(m[1])) : acc;
      }, 0);
      const maxVidSeq = mediaAssets.reduce((acc, item) => {
        const m = /^vid-(\d+)$/u.exec(String(item?.id || ""));
        return m ? Math.max(acc, Number(m[1])) : acc;
      }, 0);
      imageSeq = Math.max(maxImgSeq, Math.floor(Number(src.imageSeq) || 0));
      videoSeq = Math.max(maxVidSeq, Math.floor(Number(src.videoSeq) || 0));
      adoptedTopicRef = src.adoptedTopicRef !== undefined
        ? normalizeTopicRef(src.adoptedTopicRef, messages)
        : inferLegacyAdoptedTopicRef(messages, planState);
    },

    setFinalReviewEnabled(value) {
      finalReviewEnabled = Boolean(value);
      return finalReviewEnabled;
    },

    toggleFinalReview() {
      finalReviewEnabled = !finalReviewEnabled;
      return finalReviewEnabled;
    },

    reset() {
      messages = [];
      planState = createEmptyDirectorPlanState();
      draft = null;
      draftVersion = "polished";
      draftViewMode = "read";
      draftSideTab = "";
      draftQuotes = [];
      draftQuoteSeq = 0;
      viewMode = "plan";
      pendingKind = "";
      activeQuestions = null;
      usageTotal = emptyUsage();
      mediaAssets = [];
      stagedMedia = [];
      imageSeq = 0;
      videoSeq = 0;
      adoptedTopicRef = null;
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
        text: `故事规划这一轮没有完成：${formatDirectorPlanErrorReason(error)}。你可以修改刚才的话再试。`,
        meta: usageText(usage, "失败前")
      });
    },

    beginTopics({ direction = "", count = DIRECTOR_PLAN_TOPICS_LIMITS.defaultCount, excludeTitles = [] } = {}, creatorContext = {}) {
      if (pendingKind) return null;
      const cleanDirection = String(direction || "").trim();
      const normalizedCount = Number.isInteger(Number(count))
        ? Math.min(DIRECTOR_PLAN_TOPICS_LIMITS.maxCount, Math.max(DIRECTOR_PLAN_TOPICS_LIMITS.minCount, Number(count)))
        : DIRECTOR_PLAN_TOPICS_LIMITS.defaultCount;
      const cleanExcludes = (Array.isArray(excludeTitles) ? excludeTitles : [])
        .map((t) => String(t || "").trim())
        .filter(Boolean)
        .slice(0, DIRECTOR_PLAN_TOPICS_LIMITS.maxExcludeTitles);
      const userNote = cleanDirection
        ? `AI 帮我想 ${normalizedCount} 个轻脑洞梗籽（方向：${truncate(cleanDirection, 120)}）`
        : cleanExcludes.length
          ? `换一批不同口味的 ${normalizedCount} 个新梗籽`
          : `AI 帮我想 ${normalizedCount} 个轻脑洞梗籽`;
      push({ role: "user", text: userNote });
      pendingKind = "topics";
      viewMode = "plan";
      return {
        creatorContext,
        ...(cleanDirection ? { direction: truncate(cleanDirection, DIRECTOR_PLAN_TOPICS_LIMITS.directionChars) } : {}),
        count: normalizedCount,
        ...(cleanExcludes.length ? { excludeTitles: cleanExcludes } : {})
      };
    },

    finishTopics({ topics = [], topicReview = null, styleBible = null, librarySummary = null, usage = null } = {}) {
      pendingKind = "";
      accumulateUsage(usage);
      const cleanTopics = Array.isArray(topics) ? topics : [];
      const hasReview = Boolean(topicReview?.enabled && cleanTopics.some((t) => t?.review?.verdict === "KEEP_TOP2"));
      const topCount = cleanTopics.filter((t) => t?.review?.verdict === "KEEP_TOP2").length;
      const killedCount = cleanTopics.length - topCount;
      const introText = !cleanTopics.length
        ? "这一轮没有生成可用选题。"
        : hasReview
          ? `已结合真实角色资料构思 ${cleanTopics.length} 个选题，经盲评优中选出 ${topCount} 个 Top 推荐并附上「加狠一刀」（其余 ${killedCount} 条已折叠，随时可展开反选）：`
          : `已结合当前角色与${styleBible?.title ? `《${styleBible.title}》` : "系列设定"}构思 ${cleanTopics.length} 个选题。挑一个接着细聊，或直接出完整分场剧本：`;
      return push({
        role: "agent",
        text: introText,
        topics: cleanTopics,
        ...(topicReview ? { topicReview } : {}),
        pickedTopicId: "",
        styleBible: styleBible || null,
        librarySummary: librarySummary || null,
        meta: usageText(usage, hasReview ? "选题+盲评" : "选题")
      });
    },

    failTopics(error, usage = null) {
      pendingKind = "";
      accumulateUsage(usage);
      return push({
        role: "error",
        text: `AI 生成选题失败：${formatDirectorPlanErrorReason(error)}。你可以补充一点方向再试。`,
        meta: usageText(usage, "失败前")
      });
    },

    findTopic(messageId, topicId) {
      const msg = messages.find((item) => item.id === messageId);
      if (!msg?.topics?.length) return null;
      return msg.topics.find((item) => item.id === topicId) || null;
    },

    markTopicPicked(messageId, topicId) {
      const msg = messages.find((item) => item.id === messageId);
      if (msg && Array.isArray(msg.topics)) {
        msg.pickedTopicId = topicId;
      }
    },

    adoptTopicToPlan(topic, options = {}) {
      closePendingQuestionCard("superseded", "已改用新选定的选题");
      planState = buildPlanStateFromTopic(topic, options);
      if (options?.messageId) {
        adoptedTopicRef = normalizeTopicRef({
          messageId: options.messageId,
          topicId: options.topicId || topic?.id
        }, messages);
      } else {
        adoptedTopicRef = null;
      }
      draft = null;
      draftVersion = "polished";
      draftViewMode = "read";
      draftSideTab = "";
      draftQuotes = [];
      draftQuoteSeq = 0;
      viewMode = "plan";
      return planState;
    },

    prepareTopicPick(messageId, topicId, { autoDraft = true } = {}) {
      const topic = this.findTopic(messageId, topicId);
      if (!topic) return { ok: false };
      this.markTopicPicked(messageId, topicId);
      const hasCurrentPlan = Boolean(
        planState.premise
        || planState.confirmed.length
        || planState.beatPreview.length
      );
      if (this.isTopicAdopted(messageId, topicId) && hasCurrentPlan) {
        if (autoDraft) {
          closePendingQuestionCard("superseded", "已按最新策划直接出稿");
          draftQuotes = [];
          draftQuoteSeq = 0;
          viewMode = "plan";
          return { ok: true, topic, action: "draft_existing_plan", preservedCoCreation: true };
        }
        viewMode = "plan";
        return { ok: true, topic, action: "continue_existing_plan", preservedCoCreation: true };
      }
      this.adoptTopicToPlan(topic, { lockConfirmed: autoDraft, messageId, topicId });
      return {
        ok: true,
        topic,
        action: autoDraft ? "adopt_and_draft" : "adopt_and_discuss",
        preservedCoCreation: false
      };
    },

    allProposedTopicTitles() {
      const seen = new Set();
      const titles = [];
      for (const msg of messages) {
        for (const topic of msg.topics || []) {
          const t = String(topic?.title || "").trim();
          if (!t || seen.has(t)) continue;
          seen.add(t);
          titles.push(t);
          if (titles.length >= DIRECTOR_PLAN_TOPICS_LIMITS.maxExcludeTitles) return titles;
        }
      }
      return titles;
    },

    beginDraft({ draftFormat = "sceneScript", revisionInstruction = "", enableFinalReview: explicitFinalReview } = {}, creatorContext = {}) {
      if (pendingKind) return null;
      const instruction = String(revisionInstruction || "").trim();
      if (!planState.premise && !planState.confirmed.length && !draft) return null;
      pendingKind = "draft";
      const useFinalReview = explicitFinalReview !== undefined ? Boolean(explicitFinalReview) : finalReviewEnabled;
      const payload = {
        creatorContext,
        planState: structuredClone(planState),
        draftFormat,
        ...(useFinalReview ? { enableFinalReview: true } : {}),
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
        const hasInitial = Boolean(nextDraft.initialDraft?.storyText);
        draft = {
          ...nextDraft,
          ...(hasInitial ? {
            polishedDraft: {
              title: nextDraft.title || "",
              storyText: nextDraft.storyText || "",
              estimatedSeconds: nextDraft.estimatedSeconds,
              suggestedFixedCharacter: nextDraft.suggestedFixedCharacter || "",
              suggestedVertical: nextDraft.suggestedVertical || "",
              dialogueLines: structuredClone(nextDraft.dialogueLines || []),
              aiFilledDetails: [...(nextDraft.aiFilledDetails || [])],
              notes: [...(nextDraft.notes || [])]
            }
          } : {}),
          editedLocally: false
        };
        draftVersion = "polished";
        draftViewMode = "read";
        draftSideTab = "";
        draftQuotes = [];
        viewMode = "draft";
      }
      return draft;
    },

    setDraftViewMode(mode) {
      if (!["read", "diff", "edit"].includes(mode)) return false;
      if (mode === "diff" && !(draft?.initialDraft && draft?.polishedDraft)) return false;
      if (draftViewMode === mode) return false;
      draftViewMode = mode;
      return true;
    },

    setDraftSideTab(tab) {
      if (!["audit", "details"].includes(tab)) return false;
      if (draftSideTab === tab) return false;
      draftSideTab = tab;
      return true;
    },

    addDraftQuote({ text = "", version = "", scene = "" } = {}) {
      const cleanText = String(text || "").replace(/\s+/gu, " ").trim();
      if (cleanText.length < 2) return { ok: false, reason: "选中的片段太短" };
      const normalizedVersion = version === "initial" ? "initial" : "polished";
      const cleanScene = String(scene || "").trim().slice(0, 24);
      const bounded = truncate(cleanText, 360);
      const existing = draftQuotes.find((item) => item.version === normalizedVersion && item.text === bounded);
      if (existing) return { ok: true, duplicate: true, quote: existing };
      if (draftQuotes.length >= 4) return { ok: false, reason: "单次最多引用 4 段，请先移除一条" };
      const quote = {
        id: `dq-${++draftQuoteSeq}`,
        text: bounded,
        version: normalizedVersion,
        scene: cleanScene
      };
      draftQuotes = [...draftQuotes, quote];
      return { ok: true, duplicate: false, quote };
    },

    removeDraftQuote(id) {
      const before = draftQuotes.length;
      draftQuotes = draftQuotes.filter((item) => item.id !== id);
      return draftQuotes.length !== before;
    },

    clearDraftQuotes() {
      if (!draftQuotes.length) return false;
      draftQuotes = [];
      return true;
    },

    buildRevisionInstruction(instruction = "", { inlineQuote = null } = {}) {
      const cleanInstruction = String(instruction || "").trim();
      const formatSourceTag = (q) => {
        const verLabel = q.version === "initial" ? "初稿备份" : "精修终稿";
        return q.scene ? `${verLabel}·${q.scene}` : verLabel;
      };
      if (inlineQuote && String(inlineQuote.text || "").trim()) {
        const snippet = truncate(String(inlineQuote.text).replace(/\s+/gu, " ").trim(), 360);
        const combined = `【针对以下选中片段修改（来自${formatSourceTag(inlineQuote)}）】\n「${snippet}」\n修改意见：${cleanInstruction || "请优化这段表达与节奏"}`;
        return truncate(combined, DIRECTOR_PLAN_LIMITS.revisionInstructionChars);
      }
      if (!draftQuotes.length) {
        return truncate(cleanInstruction, DIRECTOR_PLAN_LIMITS.revisionInstructionChars);
      }
      const quoteLines = draftQuotes.map((q, idx) => (
        `【引用片段 ${idx + 1}（来自${formatSourceTag(q)}）】\n「${q.text}」`
      ));
      const suffix = cleanInstruction ? `\n修改意见：${cleanInstruction}` : "\n修改意见：请围绕以上引用片段做局部优化";
      return truncate(`${quoteLines.join("\n")}${suffix}`, DIRECTOR_PLAN_LIMITS.revisionInstructionChars);
    },

    selectDraftVersion(version) {
      if (!draft?.initialDraft || !draft?.polishedDraft) return false;
      if (version !== "polished" && version !== "initial") return false;
      if (version === draftVersion) {
        if (draftViewMode === "diff") {
          draftViewMode = "read";
          return true;
        }
        return false;
      }
      const currentKey = draftVersion === "initial" ? "initialDraft" : "polishedDraft";
      const targetKey = version === "initial" ? "initialDraft" : "polishedDraft";
      const savedCurrent = {
        ...draft[currentKey],
        title: draft.title || "",
        storyText: draft.storyText || "",
        suggestedFixedCharacter: draft.suggestedFixedCharacter || "",
        suggestedVertical: draft.suggestedVertical || ""
      };
      const target = draft[targetKey];
      draft = {
        ...draft,
        [currentKey]: savedCurrent,
        title: target.title || "",
        storyText: target.storyText || "",
        estimatedSeconds: target.estimatedSeconds,
        suggestedFixedCharacter: target.suggestedFixedCharacter || "",
        suggestedVertical: target.suggestedVertical || "",
        dialogueLines: structuredClone(target.dialogueLines || []),
        aiFilledDetails: [...(target.aiFilledDetails || [])],
        notes: [...(target.notes || [])]
      };
      draftVersion = version;
      if (draftViewMode === "diff") draftViewMode = "read";
      return true;
    },

    failDraft(error, usage = null) {
      pendingKind = "";
      accumulateUsage(usage);
      return push({
        role: "error",
        text: `生成完整故事成稿失败：${formatDirectorPlanErrorReason(error)}。你可以检查策划单后再试。`,
        meta: usageText(usage, "失败前")
      });
    },

    cancelPending() {
      if (!pendingKind) return null;
      const kind = pendingKind;
      pendingKind = "";
      const text = kind === "topics"
        ? "已停止本次选题构思。"
        : kind === "draft"
          ? "已停止本次成稿生成。"
          : "已停止本次生成。你可以修改内容后重新发送。";
      return push({ role: "system", text });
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

function normalizeUsage(value) {
  const src = value && typeof value === "object" ? value : {};
  return {
    calls: Math.max(0, Math.floor(Number(src.calls) || 0)),
    promptTokens: Math.max(0, Math.floor(Number(src.promptTokens) || 0)),
    completionTokens: Math.max(0, Math.floor(Number(src.completionTokens) || 0)),
    totalTokens: Math.max(0, Math.floor(Number(src.totalTokens) || 0)),
    estimatedCostCny: Number.isFinite(Number(src.estimatedCostCny)) && Number(src.estimatedCostCny) > 0
      ? Number(src.estimatedCostCny)
      : 0,
    hasCost: Boolean(src.hasCost)
  };
}

function serializeMediaForSnapshot(item) {
  if (!item || typeof item !== "object") return item;
  if (item.kind === "image") {
    return {
      id: item.id,
      kind: "image",
      label: item.label,
      ...(item.name ? { name: item.name } : {}),
      ...(item.mediaHash ? { mediaHash: item.mediaHash } : {}),
      ...(item.dataUrl ? { dataUrl: item.dataUrl } : {}),
      ...(item.previewUrl ? { previewUrl: item.previewUrl } : {})
    };
  }
  return {
    id: item.id,
    kind: "video",
    label: item.label,
    ...(item.name ? { name: item.name } : {}),
    ...(item.durationSeconds ? { durationSeconds: item.durationSeconds } : {}),
    ...(item.thumbnailHash ? { thumbnailHash: item.thumbnailHash } : {}),
    ...(item.thumbnailDataUrl ? { thumbnailDataUrl: item.thumbnailDataUrl } : {}),
    ...(item.previewUrl ? { previewUrl: item.previewUrl } : {}),
    frames: (item.frames || []).map((frame) => ({
      timestamp: frame.timestamp ?? 0,
      ...(frame.mediaHash ? { mediaHash: frame.mediaHash } : {}),
      ...(frame.dataUrl ? { dataUrl: frame.dataUrl } : {})
    }))
  };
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
