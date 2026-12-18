// 故事规划助手（2026-11-29）的渲染函数：宇宙摘要条、对话与结构化询问卡、
// 实时策划单、成稿审阅视图（含缺失角色/赛道自动补全框与按事件自然定长展示）。
import { STORY_SOURCE_TEXT_MAX_CHARS, normalizeStoryText, storyTextLength } from "./story-entry.js";
import { computeTopicTimelineRanges } from "./director-plan-state.js";
import { storyDurationWindow } from "./story-duration.js";
import { formatStageUsageSuffix } from "./token-usage-format.js";
import { renderDraftDiffHtml, renderDraftScriptHtml } from "./director-plan-draft-canvas.js";

export function renderDirectorPlanUniverseBar(el, creatorContext) {
  if (!el) return;
  const fixedName = extractDisplayFixedName(creatorContext.fixedCharacter);
  const charSummary = fixedName
    ? `主角 ${truncate(fixedName, 16)}`
    : (creatorContext.fixedCharacter
      ? truncate(creatorContext.fixedCharacter.replace(/\s+/gu, " "), 20)
      : "主角待定（成稿自动提炼）");
  const vertical = creatorContext.vertical ? truncate(creatorContext.vertical, 18) : "赛道待定（成稿自动提炼）";
  const duration = Number.isFinite(Number(creatorContext.targetDurationSeconds)) && Number(creatorContext.targetDurationSeconds) > 0
    ? `目标约 ${Math.round(Number(creatorContext.targetDurationSeconds))} 秒`
    : "按事件自然决定";
  const aspect = creatorContext.aspectRatio || "16:9";
  const style = creatorContext.characterArtStyle ? ` ${truncate(creatorContext.characterArtStyle, 14)}` : "";
  const items = [
    `<span class="dp-universe-item${creatorContext.fixedCharacter ? " is-strong" : ""}">${escapeHtml(charSummary)}</span>`,
    `<span class="dp-universe-item">${escapeHtml(vertical)}</span>`,
    `<span class="dp-universe-item">${escapeHtml(duration)}</span>`,
    `<span class="dp-universe-item">${escapeHtml(`${aspect}${style}`)}</span>`
  ].join(`<span class="dp-universe-sep" aria-hidden="true">·</span>`);
  el.innerHTML = `<span class="dp-universe-badge">已承接主页设定</span><div class="dp-universe-items">${items}</div>`;
}

export function renderDirectorPlanMessages(el, controller, { scrollToEnd = false, styleBibleInfo = null } = {}) {
  if (!el) return;
  const messages = controller.messages;
  if (!messages.length && !controller.pendingKind) {
    const starterA = "放学下暴雨，小满想把怕生的小橘猫带去门卫室避雨，想要一点反差萌。";
    const starterB = "想要一个轻松反转的生活片段，最后大家一起笑出来。";
    let bibleBanner = "";
    if (styleBibleInfo?.enabled) {
      bibleBanner = styleBibleInfo.disabledForEpisode
        ? `<div class="dp-empty-bible is-paused">已为本集临时关闭圣经「${escapeHtml(styleBibleInfo.title)}」（点下方「圣经」按钮可重新打开）</div>`
        : `<div class="dp-empty-bible is-on">✓ 已启用风格圣经：《${escapeHtml(styleBibleInfo.title)}》· 选题、对话与成稿均按此生成</div>`;
    } else if (styleBibleInfo?.savedTitle) {
      bibleBanner = `<div class="dp-empty-bible">本系列已保存圣经《${escapeHtml(styleBibleInfo.savedTitle)}》（当前已停用，点「资料库 → 风格圣经」可启用）</div>`;
    } else {
      bibleBanner = `<div class="dp-empty-bible">尚未配置风格圣经 · <button type="button" class="text-button dp-empty-bible-btn" data-dp-quick-bible>一键启用「45 集高反差轻喜剧圣经（盲评 9.1 分）」</button></div>`;
    }
    el.innerHTML = `<div class="dp-empty">
      <p class="dp-empty-eyebrow">PROGRESSIVE STORY PLANNER</p>
      <h3>让 AI 先帮你想好选题，<em>挑中直接出完整剧本</em>。</h3>
      <p>已承接主页固定角色与画风设定。你可以直接让 AI 带着《风格圣经》与系列资料库一次想 4 个选题，也可以自己抛个念头逐步聊成型。</p>
      ${bibleBanner}
      <div class="dp-starter-list">
        <button type="button" class="dp-starter-card is-accent" data-dp-suggest-topics>
          <span class="dp-starter-tag is-accent">推荐 · 一键出题</span>
          <span class="dp-starter-text">AI 帮我想 6 个轻脑洞梗籽（5 秒扫完，挑中细聊或直接出剧本）</span>
          <span class="dp-starter-arrow" aria-hidden="true">→</span>
        </button>
        <button type="button" class="dp-starter-card" data-dp-starter="${escapeHtml(starterA)}">
          <span class="dp-starter-tag">雨天偶遇</span>
          <span class="dp-starter-text">放学下暴雨，小满想把怕生的小橘猫带去门卫室避雨</span>
          <span class="dp-starter-arrow" aria-hidden="true">→</span>
        </button>
        <button type="button" class="dp-starter-card" data-dp-starter="${escapeHtml(starterB)}">
          <span class="dp-starter-tag">日常反转</span>
          <span class="dp-starter-text">想要一个轻松反转的生活片段，最后大家一起笑出来</span>
          <span class="dp-starter-arrow" aria-hidden="true">→</span>
        </button>
      </div>
    </div>`;
    return;
  }
  const active = controller.activeQuestions;
  const busy = Boolean(controller.pendingKind);
  const adoptedTopicRef = controller.adoptedTopicRef || null;
  const items = messages.map((msg) => messageHtml(msg, active, busy, adoptedTopicRef)).join("");
  const waitingText = controller.pendingKind === "turn"
    ? "正在顺着你的想法推演下一轮分叉…"
    : controller.pendingKind === "topics"
      ? "正在结合人物设定、系列资料与风格圣经构思一批选题…"
    : controller.pendingKind === "draft"
      ? (controller.finalReviewEnabled ? "正在写出剧本初稿，并由终审导演提炼戏眼与升级画面表现力（两步自动完成）…" : "正在按已确认策划单写出完整故事成稿…")
      : "";
  const waiting = waitingText
    ? `<div class="dp-msg dp-msg-agent dp-msg-waiting"><div class="dp-msg-waiting-row"><div><span class="dp-msg-who">故事规划助手</span><p class="dp-msg-body">${waitingText}</p></div><button type="button" class="outline-button dp-stop-inline-btn" data-dp-stop-pending aria-label="停止本次生成">■ 停止</button></div></div>`
    : "";
  el.innerHTML = items + waiting;
  if (scrollToEnd) el.scrollTop = el.scrollHeight;
}

export function renderDirectorPlanAttachments(el, controller, busy) {
  if (!el) return;
  const staged = controller.stagedMedia;
  const items = [...controller.mediaAssets, ...staged];
  for (const video of el.querySelectorAll("video[data-dp-preview]")) URL.revokeObjectURL(video.src);
  el.hidden = items.length === 0;
  el.innerHTML = items.map(item => {
    const name = escapeHtml([item.label, item.name].filter(Boolean).join(" · "));
    const state = staged.includes(item) ? (controller.pendingKind === "turn" ? "发送中" : "待发送") : "后续对话继续参考";
    let preview = "";
    if (item.previewUrl) preview = `<img alt="" src="${escapeHtml(item.previewUrl)}">`;
    else if (item.originalFile) {
      preview = `<video data-dp-preview muted playsinline preload="metadata" aria-hidden="true" src="${escapeHtml(URL.createObjectURL(item.originalFile))}"></video>`;
    }
    const extractBtn = item.kind === "video"
      ? `<button type="button" class="dp-extract-engine-btn" data-dp-extract-engine="${escapeHtml(item.id)}" title="深度脱皮提炼成可跨集复用的故事引擎卡（不翻拍原片）"${busy ? " disabled" : ""}>提炼引擎</button>`
      : "";
    return `<div class="dp-attachment">${preview}<span title="${name}">${name}<small>${state}</small></span>${extractBtn}<button type="button" data-dp-remove-media="${escapeHtml(item.id)}" aria-label="移除 ${name}"${busy ? " disabled" : ""}>×</button></div>`;
  }).join("");
}

export function libraryRefsHtml(refs, memeCandidateCount) {
  if (!Array.isArray(refs)) return "";
  const factCount = refs.filter(ref => ref.kind !== "meme").length;
  const memeUsedCount = refs.filter(ref => ref.kind === "meme").length;
  const parts = [];
  if (factCount > 0) parts.push(`引用 ${factCount} 条资料`);
  if (Number.isSafeInteger(memeCandidateCount) && memeCandidateCount > 0) {
    parts.push(`系列梗 ${memeUsedCount}/${memeCandidateCount}`);
  } else if (memeUsedCount > 0) {
    parts.push(`采用 ${memeUsedCount} 条梗`);
  }
  const summaryText = parts.join(" · ");
  if (!refs.length) return `<small class="dp-library-empty">${summaryText || "本次未引用系列资料"}</small>`;
  const rows = refs.map(ref => {
    const imageUrl = "/api/director-agent/plan/library/image/" + encodeURIComponent(ref.id) + "?series=" + encodeURIComponent(ref.series);
    const image = ref.imageSent ? `<a href="${escapeHtml(imageUrl)}" target="_blank" rel="noopener"><img src="${escapeHtml(imageUrl)}" alt="" loading="lazy">${escapeHtml(ref.imageName)}</a>` : "";
    if (ref.kind === "meme") {
      const meme = ref.meme || {};
      const link = /^https?:\/\//iu.test(meme.url || "") ? ` · <a href="${escapeHtml(meme.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(meme.title || "查看出处")}</a>` : "";
      const pinnedPill = ref.pinned ? `<span class="dp-ref-pill">本集必用</span>` : "";
      return `<li><strong>梗 · ${escapeHtml(ref.subject)}</strong>${pinnedPill}${image}<p>${escapeHtml(ref.reason)}</p><blockquote>${escapeHtml(ref.quote)}</blockquote><small>适用情境 · ${escapeHtml(meme.scene || "")}</small><small>出处 · ${escapeHtml([meme.origin, meme.videoName].filter(Boolean).join(" · "))}${link}</small></li>`;
    }
    const alwaysPill = ref.alwaysInclude ? `<span class="dp-ref-pill">常驻</span>` : "";
    return `<li><strong>${escapeHtml(ref.subject)} · ${escapeHtml(ref.facet)}</strong>${alwaysPill}${image}<p>${escapeHtml(ref.detail)}</p><small>作者原话 · ${escapeHtml(ref.source)}</small></li>`;
  }).join("");
  return `<details class="dp-library-refs"><summary>本次参考 · ${summaryText || `${refs.length} 条系列资料`}</summary><ul>${rows}</ul></details>`;
}

function messageHtml(msg, activeQuestions, busy = false, adoptedTopicRef = null) {
  const who = msg.role === "user" ? "" : msg.role === "error" ? "故事规划助手 · 出错了" : "故事规划助手";
  const whoHtml = who ? `<span class="dp-msg-who">${escapeHtml(who)}</span>` : "";
  const body = msg.text ? `<p class="dp-msg-body">${escapeHtml(msg.text)}</p>` : "";
  const files = (msg.attachments || []).map(a => escapeHtml([a.label, a.name].filter(Boolean).join(" · ")));
  const attachments = files.length ? `<p class="dp-msg-attachments">${files.join("　")}</p>` : "";
  const meta = msg.meta ? `<p class="dp-msg-meta">${escapeHtml(msg.meta)}</p>` : "";
  const qCard = msg.questions?.length ? questionCardHtml(msg, activeQuestions) : "";
  const topicsCard = msg.topics?.length ? topicsCardHtml(msg, busy, adoptedTopicRef) : "";
  const bibleBadge = msg.styleBible?.title ? `<small class="dp-library-bible-badge">已按《${escapeHtml(msg.styleBible.title)}》构思</small>` : "";
  return `<div class="dp-msg dp-msg-${escapeHtml(msg.role)}">${whoHtml}${body}${attachments}${topicsCard}${qCard}${libraryRefsHtml(msg.libraryRefs, msg.memeCandidateCount)}${bibleBadge}${meta}</div>`;
}

function stripTopicBeatPrefix(text) {
  return String(text || "").trim().replace(/^(?:【)?(?:起手|升级一|升级二|中段升级|狠收尾|收尾)(?:[（(][^）)]*[）)])?(?:】)?\s*[:：]\s*/u, "");
}

function renderSingleTopicCard(msg, topic, busy = false, adoptedTopicRef = null) {
  const picked = msg.pickedTopicId === topic.id;
  const isActiveAdopted = Boolean(adoptedTopicRef && adoptedTopicRef.messageId === msg.id && adoptedTopicRef.topicId === topic.id);
  const review = topic.review || null;
  const isTop2 = review?.verdict === "KEEP_TOP2";
  const isKilled = review?.verdict === "KILL";
  const modeLabel = topic.narrativeMode === "slice_of_life" ? "生活片段" : "剧情冲突";
  const timeline = computeTopicTimelineRanges(topic.estimatedSeconds || 55);
  const [r1, r2, r3, r4] = timeline.beats;
  const hasSecond = Boolean(String(topic.escalationSecond || "").trim());
  const extraItems = [
    topic.visualPeakMoment ? `<li><b>Q版画面爆点：</b>${escapeHtml(topic.visualPeakMoment)}</li>` : "",
    topic.delayedColdGag ? `<li><b>慢半拍冷碎梗：</b>${escapeHtml(topic.delayedColdGag)}</li>` : "",
    topic.codaPunch ? `<li><b>尾声二次暴击：</b>${escapeHtml(topic.codaPunch)}</li>` : ""
  ].filter(Boolean).join("");
  const beatsHtml = hasSecond
    ? `<li><b>起手（${r1.range}）：</b>${escapeHtml(stripTopicBeatPrefix(topic.openingHook))}</li>
      <li><b>升级一（${r2.range}）：</b>${escapeHtml(stripTopicBeatPrefix(topic.coreConflict))}</li>
      <li><b>升级二（${r3.range}）：</b>${escapeHtml(stripTopicBeatPrefix(topic.escalationSecond))}</li>
      <li><b>狠收尾（${r4.range}）：</b>${escapeHtml(stripTopicBeatPrefix(topic.endingTwist))}</li>${extraItems}`
    : `<li><b>起手（${r1.range}）：</b>${escapeHtml(stripTopicBeatPrefix(topic.openingHook))}</li>
      <li><b>中段升级（${r2.start}–${r3.end} 秒）：</b>${escapeHtml(stripTopicBeatPrefix(topic.coreConflict))}</li>
      <li><b>狠收尾（${r4.range}）：</b>${escapeHtml(stripTopicBeatPrefix(topic.endingTwist))}</li>${extraItems}`;
  const reviewBadge = isTop2
    ? `<span class="dp-topic-pill is-top2">⭐ 盲评 Top 2 · ${escapeHtml(String(review.totalScore))}/25 分</span>`
    : isKilled
      ? `<span class="dp-topic-pill is-killed">盲评淘汰 · ${escapeHtml(String(review.totalScore))}/25 分</span>`
      : "";
  const reviewBlock = review
    ? `<div class="dp-topic-review${isTop2 ? " is-top2" : " is-killed"}">
        <p class="dp-topic-critique"><b>${isTop2 ? "总编导点评" : "淘汰原因"}：</b>${escapeHtml(review.critique || "")}</p>
        ${isTop2 && review.punchUp ? `<p class="dp-topic-punchup"><b>🔥 加狠一刀（直出剧本自动带入）：</b>${escapeHtml(review.punchUp)}</p>` : ""}
      </div>`
    : "";
  const cardClass = [
    "dp-topic-card",
    picked ? "is-picked" : "",
    isTop2 ? "is-top2" : "",
    isKilled ? "is-killed" : ""
  ].filter(Boolean).join(" ");
  return `<article class="${cardClass}">
    <div class="dp-topic-head">
      <span class="dp-topic-num">${escapeHtml(topic.id)}</span>
      <strong>${escapeHtml(topic.title)}</strong>
      <div class="dp-topic-pills">
        ${reviewBadge}
        <span class="dp-topic-pill">${modeLabel}</span>
        <span class="dp-topic-pill">约 ${timeline.total} 秒</span>
        ${topic.engineName ? `<span class="dp-topic-pill is-engine" title="喜剧原型/引擎：${escapeHtml(topic.engineName)}">原型：${escapeHtml(topic.engineName)}</span>` : ""}
        ${picked ? `<span class="dp-topic-pill is-picked">已选中</span>` : ""}
      </div>
    </div>
    <p class="dp-topic-tagline">${escapeHtml(topic.tagline)}</p>
    <p class="dp-topic-cast"><b>出镜角色：</b>${escapeHtml((topic.cast || []).join("、"))}</p>
    <ul class="dp-topic-beats">
      ${beatsHtml}
    </ul>
    ${reviewBlock}
    <div class="dp-topic-actions">
      <button type="button" class="outline-button" data-dp-pick-topic-plan="${escapeHtml(msg.id)}:${escapeHtml(topic.id)}"${busy ? " disabled" : ""}>${isActiveAdopted ? "继续共创" : "选这个，接着细聊"}</button>
      <button type="button" class="primary-button dp-topic-draft-btn" data-dp-pick-topic-draft="${escapeHtml(msg.id)}:${escapeHtml(topic.id)}"${busy ? " disabled" : ""}>${isActiveAdopted ? "按最新策划出稿 →" : "选这个，直接出完整剧本 →"}</button>
    </div>
  </article>`;
}

function topicsCardHtml(msg, busy = false, adoptedTopicRef = null) {
  const list = Array.isArray(msg.topics) ? msg.topics : [];
  const topList = list.filter((t) => t?.review?.verdict === "KEEP_TOP2");
  const killedList = list.filter((t) => t?.review?.verdict === "KILL");
  let bodyHtml = "";
  if (topList.length && killedList.length) {
    const pickedKilled = killedList.some((t) => t.id === msg.pickedTopicId);
    const topCards = topList.map((topic) => renderSingleTopicCard(msg, topic, busy, adoptedTopicRef)).join("");
    const killedCards = killedList.map((topic) => renderSingleTopicCard(msg, topic, busy, adoptedTopicRef)).join("");
    bodyHtml = `<div class="dp-topics-list">${topCards}</div>
      <details class="dp-topics-killed"${pickedKilled ? " open" : ""}>
        <summary>查看被盲评淘汰的 ${killedList.length} 条候选（含毙稿理由，可随时反选）</summary>
        <div class="dp-topics-list">${killedCards}</div>
      </details>`;
  } else {
    const cards = list.map((topic) => renderSingleTopicCard(msg, topic, busy, adoptedTopicRef)).join("");
    bodyHtml = `<div class="dp-topics-list">${cards}</div>`;
  }
  return `${bodyHtml}<div class="dp-topics-footer"><button type="button" class="outline-button dp-more-topics-btn" data-dp-more-topics${busy ? " disabled" : ""}>换一批选题</button></div>`;
}

function questionCardHtml(msg, activeQuestions) {
  if (msg.questionCardState !== "pending" || !activeQuestions || activeQuestions.messageId !== msg.id) {
    const label = msg.questionCardState === "answered"
      ? `✓ 已确认：${msg.answerPreview || "已提交选择"}`
      : msg.questionCardState === "skipped"
        ? "已跳过这组问题"
        : "已改用你的新想法";
    return `<div class="dp-qcard-collapsed">${escapeHtml(label)}</div>`;
  }

  const questions = activeQuestions.questions;
  const activeIdx = Math.max(0, Math.min(questions.length - 1, activeQuestions.activeIndex || 0));
  const currentQ = questions[activeIdx];
  const sel = activeQuestions.selections[currentQ.id] || null;
  const answeredCount = Object.keys(activeQuestions.selections).length;

  const qCountPill = `<span class="dp-qcount-pill">问题 ${activeIdx + 1} / ${questions.length}</span>`;
  const tabs = questions.length > 1
    ? `<div class="dp-qhead">${qCountPill}<div class="dp-qtabs" role="tablist">${questions.map((q, index) => {
      const done = Boolean(activeQuestions.selections[q.id]);
      const active = index === activeIdx;
      return `<button type="button" class="dp-qtab${active ? " is-active" : ""}${done ? " is-done" : ""}" data-dp-qtab="${index}">`
        + `${done ? "<i>✓</i>" : ""}<span>${escapeHtml(q.header)}</span></button>`;
    }).join("")}</div></div>`
    : `<div class="dp-qhead">${qCountPill}<span class="dp-qsingle-chip">${escapeHtml(currentQ.header)}</span></div>`;

  const options = currentQ.options.map((opt) => {
    const selected = sel?.choiceType === "option" && sel.selectedOptionId === opt.id;
    return `<button type="button" class="dp-option${selected ? " is-selected" : ""}" data-dp-option="${escapeHtml(currentQ.id)}:${escapeHtml(opt.id)}" data-dp-option-label="${escapeHtml(opt.label)}">`
      + `<span class="dp-option-radio" aria-hidden="true"></span>`
      + `<span class="dp-option-copy">`
      + `<span class="dp-option-head"><strong>${escapeHtml(opt.label)}</strong>${opt.recommended ? `<em class="dp-rec-badge">推荐</em>` : ""}</span>`
      + `<small>${escapeHtml(opt.reason)}</small>`
      + `</span>`
      + `</button>`;
  }).join("");

  const customVal = sel?.choiceType === "custom" ? sel.text : "";
  const delegated = sel?.choiceType === "delegate";
  const nextBtn = activeIdx < questions.length - 1
    ? `<button type="button" class="outline-button dp-qnext" data-dp-qtab="${activeIdx + 1}">下一题 →</button>`
    : "";

  return `<div class="dp-qcard" data-dp-qcard="${escapeHtml(msg.id)}">
    ${tabs}
    <p class="dp-qtitle">${escapeHtml(currentQ.question)}</p>
    <div class="dp-options">${options}</div>
    <div class="dp-qcustom">
      <input type="text" class="dp-qcustom-input" data-dp-custom="${escapeHtml(currentQ.id)}" value="${escapeHtml(customVal)}" placeholder="或者写下你自己的想法…" maxlength="300">
    </div>
    <div class="dp-qfooter">
      <div class="dp-qfooter-left">
        ${currentQ.allowDelegate ? `<button type="button" class="outline-button dp-delegate-btn${delegated ? " is-selected" : ""}" data-dp-delegate="${escapeHtml(currentQ.id)}">${delegated ? "✓ 这项交给 AI 定" : "这项交给 AI 定"}</button>` : ""}
        <button type="button" class="text-button" data-dp-qskip>暂跳过</button>
      </div>
      <div class="dp-qfooter-right">
        ${nextBtn}
        <button type="button" class="primary-button dp-qsubmit" data-dp-qsubmit ${answeredCount ? "" : "disabled"}>提交本轮选择（${answeredCount}/${questions.length}）</button>
      </div>
    </div>
  </div>`;
}

export function summarizeDirectorPlanSheetTrigger(controller) {
  const state = controller?.planState || { confirmed: [], openTopics: [] };
  const confirmedCount = Array.isArray(state.confirmed) ? state.confirmed.length : 0;
  const openCount = Array.isArray(state.openTopics) ? state.openTopics.length : 0;
  const total = Math.max(3, confirmedCount + openCount);
  const ready = Boolean(controller?.lastReadiness?.readyForDraft || confirmedCount >= 3);
  if (controller?.draft) {
    return { label: "查看成稿", tone: "ready", hasDraft: true };
  }
  if (ready) {
    return { label: `策划单 ${confirmedCount}/${total}`, tone: "ready", hasDraft: false };
  }
  return { label: `策划单 ${confirmedCount}/${total}`, tone: confirmedCount > 0 ? "progress" : "idle", hasDraft: false };
}

export function renderDirectorPlanSheet(el, controller, creatorContext) {
  if (!el) return;
  const state = controller.planState;
  const explicitTarget = Number(creatorContext.targetDurationSeconds);
  const window = Number.isFinite(explicitTarget) && explicitTarget > 0 ? storyDurationWindow(explicitTarget) : null;
  const beatTotal = (state.beatPreview || []).reduce((sum, b) => sum + (Number(b.approxSeconds) || 0), 0);
  const lastReadiness = [...controller.messages].reverse().find((m) => m.readiness)?.readiness || null;
  const hasCore = Boolean(state.premise || state.confirmed.length);
  const hasAnyPlanData = Boolean(
    hasCore || state.delegated.length || state.openingPremises.length || state.lockedDialogue.length
    || state.openTopics.length || state.beatPreview.length
  );
  const busy = Boolean(controller.pendingKind);
  const usageSuffix = controller.usageTotal.calls
    ? formatStageUsageSuffix({
      calls: controller.usageTotal.calls,
      promptTokens: controller.usageTotal.promptTokens,
      completionTokens: controller.usageTotal.completionTokens,
      totalTokens: controller.usageTotal.totalTokens,
      ...(controller.usageTotal.hasCost ? { estimatedCostCny: controller.usageTotal.estimatedCostCny } : {})
    }, { label: "本次规划" }).replace(/^ · /u, "")
    : "尚未调用模型 · 0 / 3 项已就绪";

  const modeBadge = state.narrativeMode === "slice_of_life"
    ? "生活片段型"
    : state.narrativeMode === "dramatic"
      ? "剧情冲突型"
      : "取向待定";
  const readyHighlight = lastReadiness?.status === "ready_for_draft";

  const headerAction = controller.draft
    ? `<button type="button" class="dp-slate-pill-btn" data-dp-view="draft">查看成稿 →</button>`
    : readyHighlight
      ? `<span class="dp-slate-pill is-ready">已就绪</span>`
      : `<span class="dp-slate-pill">${state.confirmed.length} / 3 拍</span>`;

  let bodyHtml = "";
  if (!hasAnyPlanData) {
    bodyHtml = `<div class="dp-sheet-scroll">
      <div class="dp-slate-rail">
        <div class="dp-slate-step is-active">
          <span class="dp-slate-node">01</span>
          <div class="dp-slate-step-head"><strong>抛一个念头或场景</strong></div>
          <p>决定主角当下想做什么、遇见什么麻烦</p>
        </div>
        <div class="dp-slate-step is-idle">
          <span class="dp-slate-node">02</span>
          <div class="dp-slate-step-head"><strong>拍板 1–3 个关键分叉</strong></div>
          <p>逐步定下冲突升级、反转或留白方向</p>
        </div>
        <div class="dp-slate-step is-idle">
          <span class="dp-slate-node">03</span>
          <div class="dp-slate-step-head"><strong>生成完整故事草案</strong></div>
          <p>锁定台词与节奏，一键拆成可拍镜头</p>
        </div>
      </div>
      <div class="dp-guide-stats">
        <span>已确认 0</span><span aria-hidden="true">·</span>
        <span>AI 自主 0</span><span aria-hidden="true">·</span>
        <span>待决 0</span>
      </div>
    </div>`;
  } else {
    const confirmedSteps = state.confirmed.map((item) => `<div class="dp-slate-step is-done">
      <span class="dp-slate-node">✓</span>
      <div class="dp-slate-step-head">
        <strong>${escapeHtml(item.topic)}</strong>
        <div class="dp-slate-ops">
          <button type="button" class="dp-slate-op-btn" data-dp-revise="${escapeHtml(item.statement)}" title="在输入框改这一条">改</button>
          <button type="button" class="dp-slate-op-btn" data-dp-remove-confirmed="${escapeHtml(item.id)}" title="移除这条决定">×</button>
        </div>
      </div>
      <p>${escapeHtml(item.statement)}</p>
    </div>`).join("");

    const pendingStep = state.openTopics.length
      ? `<div class="dp-slate-step is-active">
        <span class="dp-slate-node">${String(state.confirmed.length + 1).padStart(2, "0")}</span>
        <div class="dp-slate-step-head"><strong>待决分叉</strong></div>
        <div class="dp-tags">${state.openTopics.map((topic) => `<span class="dp-tag">${escapeHtml(topic)}</span>`).join("")}</div>
      </div>`
      : "";

    const railHtml = (confirmedSteps || pendingStep)
      ? `<div class="dp-slate-rail">${confirmedSteps}${pendingStep}</div>`
      : `<p class="dp-sheet-empty">随着你的回答，这里会逐步记录已拍板决定。</p>`;

    const delegatedHtml = state.delegated.length
      ? `<section class="dp-sheet-sec">
        <h5>已授权 AI 自主（${state.delegated.length}）</h5>
        <ul class="dp-sheet-list">${state.delegated.map((item) => `<li>
          <div class="dp-sheet-item-text"><b>${escapeHtml(item.topic)}</b><span>${escapeHtml(item.scope)}</span></div>
          <button type="button" class="dp-slate-op-btn" data-dp-remove-delegated="${escapeHtml(item.id)}" title="收回授权">×</button>
        </li>`).join("")}</ul>
      </section>`
      : "";

    const openingHtml = state.openingPremises.length
      ? `<section class="dp-sheet-sec"><h5>开场前当前事实</h5><ul class="dp-sheet-list">${state.openingPremises.map((line, index) => `<li>
        <div class="dp-sheet-item-text"><span>${escapeHtml(line)}</span></div>
        <button type="button" class="dp-slate-op-btn" data-dp-remove-opening="${index}" title="移除">×</button>
      </li>`).join("")}</ul></section>`
      : "";

    const lockedHtml = state.lockedDialogue.length
      ? `<section class="dp-sheet-sec"><h5>要求保留的台词（采纳后逐字锁定）</h5><ul class="dp-sheet-list">${state.lockedDialogue.map((line, index) => `<li>
        <div class="dp-sheet-item-text"><span>「${escapeHtml(line)}」</span></div>
        <button type="button" class="dp-slate-op-btn" data-dp-remove-dialogue="${index}" title="移除">×</button>
      </li>`).join("")}</ul></section>`
      : "";

    const beatDurationHint = beatTotal
      ? (window ? `<small>约 ${beatTotal} 秒（目标 ${window.min}–${window.max} 秒）</small>` : `<small>自然约 ${beatTotal} 秒（按事件定长）</small>`)
      : "";

    const beatsHtml = state.beatPreview.length
      ? `<section class="dp-sheet-sec dp-sheet-sec-lined">
        <h5>脉络预览 ${beatDurationHint}</h5>
        <ol class="dp-beats">${state.beatPreview.map((beat) => `<li class="dp-beat dp-beat-${escapeHtml(beat.status)}">
          <div class="dp-beat-head">
            <span class="dp-beat-num">${String(beat.order).padStart(2, "0")}</span>
            <strong>${escapeHtml(beat.label)}</strong>
            <small>约 ${beat.approxSeconds} 秒 · ${beatStatusText(beat.status)}</small>
          </div>
          <p>${escapeHtml(beat.summary)}</p>
        </li>`).join("")}</ol>
      </section>`
      : "";

    bodyHtml = `<div class="dp-sheet-scroll">
      ${state.premise ? `<p class="dp-sheet-premise">${escapeHtml(state.premise)}</p>` : ""}
      ${lastReadiness?.summary && !readyHighlight ? `<p class="dp-readiness">${escapeHtml(lastReadiness.summary)}</p>` : ""}
      ${railHtml}
      ${openingHtml}
      ${lockedHtml}
      ${delegatedHtml}
      ${beatsHtml}
    </div>`;
  }

  const ctaToneClass = readyHighlight ? "is-payoff" : hasCore ? "is-dark" : "is-muted";
  const ctaTitle = controller.draft ? "按最新策划单重写成稿" : "生成完整故事草案";
  const ctaSub = !hasCore
    ? "先聊出核心念头后即可一键成稿"
    : controller.finalReviewEnabled
      ? (controller.draft ? "保留已拍板方向，重写并由终审导演升级画面表现力" : "先写初稿，再由终审导演提炼戏眼与升级画面 · 保留初稿备份")
      : (controller.draft ? "保留已拍板方向，重新整理正文与台词" : "按已拍板方向成稿 · 自动补全细节与台词");

  el.innerHTML = `<div class="dp-mobile-sheet-handle" aria-hidden="true"></div>
  <div class="dp-sheet-head">
    <div>
      <span class="dp-sheet-mode">SLATE · ${escapeHtml(modeBadge)}</span>
      <h4>${escapeHtml(state.workingTitle || "实时策划单")}</h4>
    </div>
    <div class="dp-sheet-head-right">
      ${headerAction}
      <button type="button" class="dp-mobile-sheet-close" data-dp-close-sheet aria-label="收起策划单">×</button>
    </div>
  </div>
  ${bodyHtml}
  <div class="dp-sheet-footer">
    <small class="dp-usage-summary">${escapeHtml(usageSuffix)}</small>
    <div class="dp-sheet-actions">
      <button type="button" class="dp-slate-cta ${ctaToneClass} dp-generate-draft-btn" data-dp-draft="sceneScript" ${hasCore && !busy ? "" : "disabled"}>
        <span class="dp-cta-copy">
          <strong class="dp-cta-title">${escapeHtml(ctaTitle)}</strong>
          <small class="dp-cta-sub">${escapeHtml(ctaSub)}</small>
        </span>
        <span class="dp-cta-arrow" aria-hidden="true">→</span>
      </button>
    </div>
  </div>`;
}

export function renderDirectorPlanDraftQuotes(trayEl, controller, busy = false) {
  if (!trayEl) return;
  const quotes = Array.isArray(controller?.draftQuotes) ? controller.draftQuotes : [];
  trayEl.classList.toggle("hidden", quotes.length === 0);
  trayEl.innerHTML = quotes.map((q) => {
    const isInitial = q.version === "initial";
    const sourceLabel = `${isInitial ? "初稿备份" : "精修终稿"}${q.scene ? ` · ${q.scene}` : ""}`;
    return `<span class="dp-quote-chip" title="${escapeHtml(q.text)}">
      <span class="dp-quote-src${isInitial ? " is-initial" : ""}">${escapeHtml(sourceLabel)}</span>
      <span class="dp-quote-text">「${escapeHtml(q.text)}」</span>
      <button type="button" class="dp-quote-rm" data-dp-remove-quote="${escapeHtml(q.id)}" aria-label="移除引用"${busy ? " disabled" : ""}>×</button>
    </span>`;
  }).join("");
}

export function renderDirectorPlanDraftView(el, controller, creatorContext, { draftSheetOpen = false } = {}) {
  if (!el || !controller.draft) return;
  const draft = controller.draft;
  const normalized = normalizeStoryText(draft.storyText || "");
  const charCount = storyTextLength(normalized);
  const overLimit = charCount > STORY_SOURCE_TEXT_MAX_CHARS;
  const effectiveCharacter = creatorContext.fixedCharacter || draft.suggestedFixedCharacter || "";
  const effectiveVertical = creatorContext.vertical || draft.suggestedVertical || "";
  const fixedName = extractDisplayFixedName(effectiveCharacter);
  const hasProtagonist = !fixedName || normalized.includes(fixedName);
  const busy = controller.pendingKind === "draft";
  const missingCharacter = !String(creatorContext.fixedCharacter || "").trim();
  const missingVertical = !String(creatorContext.vertical || "").trim();
  const canStartDirectly = Boolean(normalized && !overLimit && !busy && String(effectiveCharacter).trim() && String(effectiveVertical).trim());

  const hasVersionSwitch = Boolean(draft.initialDraft && draft.polishedDraft);
  const isDiffView = hasVersionSwitch && controller.draftViewMode === "diff";
  const isEditMode = !isDiffView && controller.draftViewMode === "edit";
  const isPolishedVersion = controller.draftVersion !== "initial";

  const auditItems = Array.isArray(draft.finalReview?.auditItems) ? draft.finalReview.auditItems : [];
  const storySoul = draft.finalReview?.storySoul && typeof draft.finalReview.storySoul === "object"
    ? draft.finalReview.storySoul
    : null;
  const creativeEdits = Array.isArray(draft.finalReview?.creativeEdits) ? draft.finalReview.creativeEdits : [];
  const cuts = Array.isArray(draft.finalReview?.cuts) ? draft.finalReview.cuts : [];
  const hasDirectorSoul = Boolean(storySoul && (storySoul.coreIntent || storySoul.signatureMoment));
  const revisedItems = auditItems.filter((item) => item.status === "revised");
  const passedItems = auditItems.filter((item) => item.status !== "revised");
  const revisedCount = Number.isFinite(Number(draft.finalReview?.revisedCount))
    ? Number(draft.finalReview.revisedCount)
    : (creativeEdits.length + cuts.length || revisedItems.length);
  const hasAudit = Boolean(hasDirectorSoul || auditItems.length > 0);
  const activeSideTab = controller.draftSideTab || (hasAudit ? "audit" : "details");

  const suggestedUniverseHtml = (missingCharacter || missingVertical)
    ? `<section class="dp-suggested-universe">
      <div class="dp-suggested-head">
        <strong>已自动补全角色与赛道草案</strong>
        <small>右侧原本留空，采纳后将只补空位不覆盖已填内容</small>
      </div>
      ${missingCharacter ? `<label class="field">
        <span>固定角色草案</span>
        <textarea id="directorPlanSuggestedCharacter" rows="3" maxlength="400">${escapeHtml(draft.suggestedFixedCharacter || "")}</textarea>
      </label>` : ""}
      ${missingVertical ? `<label class="field">
        <span>垂直赛道草案</span>
        <textarea id="directorPlanSuggestedVertical" rows="2" maxlength="120">${escapeHtml(draft.suggestedVertical || "")}</textarea>
      </label>` : ""}
    </section>`
    : "";

  const filledHtml = draft.aiFilledDetails?.length
    ? draft.aiFilledDetails.map((item) => `<li>${escapeHtml(item)}</li>`).join("")
    : `<li>无额外自主补充</li>`;
  const dialogueCount = Array.isArray(draft.dialogueLines) ? draft.dialogueLines.length : 0;
  const dialogueHtml = dialogueCount
    ? draft.dialogueLines.map((item) => {
      const fullLine = `${item.speaker}：${item.line}`;
      return `<li class="dp-dlg-row">
        <div class="dp-dlg-copy"><b>${escapeHtml(item.speaker)}：</b><span>「${escapeHtml(item.line)}」</span></div>
        <button type="button" class="dp-dlg-quote-btn" data-dp-quote-dialogue="${escapeHtml(fullLine)}"${busy ? " disabled" : ""}>引用</button>
      </li>`;
    }).join("")
    : `<li class="dp-dlg-empty">本稿无台词（纯画面动作表演）</li>`;
  const notesHtml = draft.notes?.length
    ? draft.notes.map((item) => `<li>${escapeHtml(item)}</li>`).join("")
    : "";

  const shortSeconds = Number.isFinite(Number(creatorContext.targetDurationSeconds)) && Number(creatorContext.targetDurationSeconds) > 0
    ? (draft.estimatedSeconds || Math.round(Number(creatorContext.targetDurationSeconds)))
    : (draft.estimatedSeconds || 45);
  const durationText = Number.isFinite(Number(creatorContext.targetDurationSeconds)) && Number(creatorContext.targetDurationSeconds) > 0
    ? `预估 ${shortSeconds} 秒`
    : `按事件估算约 ${shortSeconds} 秒`;

  const sidePill = fixedName && hasProtagonist
    ? (draft.finalReview
      ? `<span class="dp-slate-pill is-ready">${!isPolishedVersion ? "初稿备份" : "已终审精修"}</span>`
      : `<span class="dp-slate-pill is-ready">台词可锁定</span>`)
    : `<span class="dp-slate-pill is-warn">需核对主角</span>`;
  const stickyMetaText = hasAudit
    ? (hasDirectorSoul
      ? `导演升维 ${revisedCount} 处 · 台词 ${dialogueCount}`
      : `排雷 ${revisedCount}/${auditItems.length} · 台词 ${dialogueCount}`)
    : `台词 ${dialogueCount} · 细节核对`;

  const versionTabsHtml = hasVersionSwitch
    ? `<div class="dp-draft-version-tabs" role="tablist" aria-label="成稿版本切换">
        <button type="button" class="dp-draft-vtab${!isDiffView && isPolishedVersion ? " is-active" : ""}" data-dp-draft-version="polished" role="tab" aria-selected="${!isDiffView && isPolishedVersion ? "true" : "false"}"${busy ? " disabled" : ""}>
          <span>精修终稿</span>${revisedCount > 0 ? `<em class="dp-vtab-badge">精修 ${revisedCount} 项</em>` : ""}
        </button>
        <button type="button" class="dp-draft-vtab${!isDiffView && !isPolishedVersion ? " is-active" : ""}" data-dp-draft-version="initial" role="tab" aria-selected="${!isDiffView && !isPolishedVersion ? "true" : "false"}"${busy ? " disabled" : ""}>初稿备份</button>
        <button type="button" class="dp-draft-vtab${isDiffView ? " is-active" : ""}" data-dp-draft-view-diff role="tab" aria-selected="${isDiffView ? "true" : "false"}"${busy ? " disabled" : ""}>改动对比</button>
      </div>`
    : "";

  const diffResult = isDiffView
    ? renderDraftDiffHtml(draft.initialDraft?.storyText || "", draft.polishedDraft?.storyText || draft.storyText || "")
    : null;
  const canvasBodyHtml = isDiffView ? diffResult.html : renderDraftScriptHtml(draft.storyText || "");

  const initialSec = Number(draft.initialDraft?.estimatedSeconds);
  const polishedSec = Number(draft.polishedDraft?.estimatedSeconds);
  const diffTimeLabel = Number.isFinite(initialSec) && Number.isFinite(polishedSec) && initialSec !== polishedSec
    ? `${initialSec}s → ${polishedSec}s`
    : (diffResult ? `${diffResult.charDelta >= 0 ? "+" : ""}${diffResult.charDelta} 字` : "");

  const versionBannerHtml = isDiffView
    ? `<div class="dp-paper-banner is-diff">
        <span><strong>初稿 → 精修终稿 变动对比</strong> · 红删为排雷移除，绿底为精修升级（支持划词引用）</span>
        <span class="dp-banner-metric">${escapeHtml(diffResult.changedCount ? `共 ${diffResult.changedCount} 处改动${diffTimeLabel ? ` · ${diffTimeLabel}` : ""}` : "初稿与精修终稿正文一致")}</span>
      </div>`
    : (hasVersionSwitch && !isPolishedVersion
      ? `<div class="dp-paper-banner is-initial">
          <span>当前正在查看 <strong>初稿备份</strong> · 划词可跨版本引用到改稿栏，也可直接采纳</span>
          <button type="button" class="dp-banner-link" data-dp-draft-version="polished"${busy ? " disabled" : ""}>回到精修终稿</button>
        </div>`
      : "");

  const baselineChecklistHtml = auditItems.length
    ? `<ul class="dp-audit-list">
        ${revisedItems.map((item) => `<li class="dp-audit-item is-revised">
          <div class="dp-audit-item-head">
            <b>${escapeHtml(item.dimension)}</b>
            ${hasVersionSwitch
              ? `<button type="button" class="dp-audit-jump" data-dp-draft-view-diff${busy ? " disabled" : ""}>看改动 →</button>`
              : `<span class="dp-audit-badge is-revised">已精修</span>`}
          </div>
          <p class="dp-audit-detail"><span>排雷：</span>${escapeHtml(item.finding)}</p>
          <p class="dp-audit-detail"><span>精修：</span>${escapeHtml(item.action)}</p>
        </li>`).join("")}
        ${passedItems.map((item) => `<li class="dp-audit-item is-passed is-compact">
          <div class="dp-audit-item-head">
            <b>${escapeHtml(item.dimension)}</b>
            <span class="dp-audit-badge is-passed">✓ 通过</span>
          </div>
        </li>`).join("")}
      </ul>`
    : "";

  const auditCardHtml = !hasAudit
    ? ""
    : hasDirectorSoul
      ? `<section class="dp-audit-card dp-director-card" aria-label="导演终审 · 戏眼与画面升维">
          <div class="dp-audit-head">
            <strong>导演终审 · 戏眼与画面升维</strong>
            <span class="dp-audit-count ${revisedCount > 0 ? "is-revised" : "is-passed"}">${revisedCount > 0 ? `已精修 ${revisedCount} 处` : "原稿演法已饱满"}</span>
          </div>
          ${draft.finalReview.summary ? `<p class="dp-audit-summary">${escapeHtml(draft.finalReview.summary)}</p>` : ""}
          <div class="dp-soul-box">
            ${storySoul.coreIntent ? `<div class="dp-soul-row">
              <span class="dp-soul-label">本篇主要想表现什么</span>
              <p class="dp-soul-text">${escapeHtml(storySoul.coreIntent)}</p>
            </div>` : ""}
            ${storySoul.signatureMoment ? `<div class="dp-soul-row">
              <span class="dp-soul-label">最值得记住的一帧画面</span>
              <p class="dp-soul-text">${escapeHtml(storySoul.signatureMoment)}</p>
            </div>` : ""}
          </div>
          ${creativeEdits.length ? `<ul class="dp-audit-list dp-creative-list">
            ${creativeEdits.map((edit) => `<li class="dp-audit-item is-revised dp-creative-item">
              <div class="dp-audit-item-head">
                <b>${escapeHtml(edit.beatLabel)}</b>
                ${hasVersionSwitch
                  ? `<button type="button" class="dp-audit-jump" data-dp-draft-view-diff${busy ? " disabled" : ""}>看改动 →</button>`
                  : `<span class="dp-audit-badge is-revised">画面升维</span>`}
              </div>
              <p class="dp-audit-detail dp-anchor-quote"><span>初稿原句：</span>「${escapeHtml(edit.beforeAnchor)}」</p>
              <p class="dp-audit-detail"><span>干瘪诊断：</span>${escapeHtml(edit.diagnosis)}</p>
              <p class="dp-audit-detail dp-upgrade-plan"><span>导演加戏：</span>${escapeHtml(edit.upgradePlan)}</p>
              <p class="dp-audit-detail"><span>观众体感：</span>${escapeHtml(edit.expectedEffect)}</p>
            </li>`).join("")}
          </ul>` : ""}
          ${cuts.length ? `<ul class="dp-audit-list dp-cuts-list">
            ${cuts.map((cut) => `<li class="dp-audit-item dp-cut-item">
              <div class="dp-audit-item-head">
                <b>精简腾空间 · ${escapeHtml(cut.target)}</b>
                <span class="dp-audit-badge is-cut">已瘦身</span>
              </div>
              <p class="dp-audit-detail"><span>导演理由：</span>${escapeHtml(cut.reason)}</p>
            </li>`).join("")}
          </ul>` : ""}
          ${auditItems.length ? `<details class="dp-baseline-details"${revisedItems.length > 0 && !creativeEdits.length ? " open" : ""}>
            <summary>底线防穿帮复核（${passedItems.length}/${auditItems.length} 项通过${revisedItems.length ? ` · 修正 ${revisedItems.length} 项` : ""}）</summary>
            ${baselineChecklistHtml}
          </details>` : ""}
        </section>`
      : `<section class="dp-audit-card" aria-label="终审排雷清单">
          <div class="dp-audit-head">
            <strong>终审排雷清单</strong>
            <span class="dp-audit-count ${revisedCount > 0 ? "is-revised" : "is-passed"}">${revisedCount > 0 ? `已精修 ${revisedCount} 项` : "5 项全部通过"}</span>
          </div>
          ${draft.finalReview.summary ? `<p class="dp-audit-summary">${escapeHtml(draft.finalReview.summary)}</p>` : ""}
          ${baselineChecklistHtml}
        </section>`;

  const sideTabsHtml = hasAudit
    ? `<div class="dp-side-tabs" role="tablist" aria-label="成稿核对分栏">
        <button type="button" class="dp-side-tab${activeSideTab === "audit" ? " is-active" : ""}" data-dp-side-tab="audit" role="tab" aria-selected="${activeSideTab === "audit" ? "true" : "false"}">${hasDirectorSoul ? `导演终审 (${revisedCount})` : `终审排雷 (${revisedCount}/${auditItems.length})`}</button>
        <button type="button" class="dp-side-tab${activeSideTab === "details" ? " is-active" : ""}" data-dp-side-tab="details" role="tab" aria-selected="${activeSideTab === "details" ? "true" : "false"}">台词与细节 (${dialogueCount})</button>
      </div>`
    : "";

  const finalReviewOn = Boolean(controller.finalReviewEnabled);
  const existingQuotes = Array.isArray(controller.draftQuotes) ? controller.draftQuotes : [];

  el.innerHTML = `<div class="dp-draft-shell">
    <div class="dp-draft-main">
      <div class="dp-draft-topbar">
        <div class="dp-draft-topbar-left">
          <button type="button" class="text-button dp-back-btn" data-dp-view="plan"><span class="dp-back-full">← 返回继续规划</span><span class="dp-back-short">← 返回</span></button>
          ${versionTabsHtml}
        </div>
        <div class="dp-draft-topbar-right">
          <div class="dp-mode-switch" role="tablist" aria-label="正文阅读与源码模式">
            <button type="button" class="dp-mode-btn${!isEditMode ? " is-active" : ""}" data-dp-draft-mode="read" role="tab" aria-selected="${!isEditMode ? "true" : "false"}"${busy ? " disabled" : ""}>阅读划词</button>
            <button type="button" class="dp-mode-btn${isEditMode ? " is-active" : ""}" data-dp-draft-mode="edit" role="tab" aria-selected="${isEditMode ? "true" : "false"}"${busy ? " disabled" : ""}>手改原文</button>
          </div>
          <button type="button" class="dp-copy-draft-btn" data-dp-copy-draft title="复制当前版本正文" aria-label="复制当前版本正文">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
          </button>
        </div>
      </div>

      <div class="dp-paper-wrap${busy ? " is-busy" : ""}">
        <div class="dp-paper-bar">
          <div class="dp-draft-stats">
            <span class="${overLimit ? "is-warn" : ""}">${charCount} / ${STORY_SOURCE_TEXT_MAX_CHARS} 字</span>
            <span class="dp-stats-dot" aria-hidden="true">·</span>
            <span class="dp-stat-full">${escapeHtml(durationText)}</span>
            <span class="dp-stat-short">~${shortSeconds}秒</span>
            <span class="dp-stats-dot" aria-hidden="true">·</span>
            <span class="${hasProtagonist ? "is-ok" : "is-warn"}" data-dp-protagonist-status>${fixedName ? (hasProtagonist ? `✓ 已含主角「${escapeHtml(fixedName)}」` : `⚠ 正文未出现主角「${escapeHtml(fixedName)}」`) : "⚠ 需填写主角设定"}</span>
          </div>
          <span class="dp-paper-hint">${isEditMode ? "源码编辑中 · 实时同步正文" : "拖选任意句子 → 添加到改稿 / 行内编辑"}</span>
          <div class="dp-paper-mobile-tools">
            <div class="dp-mode-switch" role="tablist" aria-label="正文阅读与源码模式">
              <button type="button" class="dp-mode-btn${!isEditMode ? " is-active" : ""}" data-dp-draft-mode="read" role="tab" aria-selected="${!isEditMode ? "true" : "false"}"${busy ? " disabled" : ""}>划词</button>
              <button type="button" class="dp-mode-btn${isEditMode ? " is-active" : ""}" data-dp-draft-mode="edit" role="tab" aria-selected="${isEditMode ? "true" : "false"}"${busy ? " disabled" : ""}>手改</button>
            </div>
            <button type="button" class="dp-copy-draft-btn" data-dp-copy-draft title="复制当前版本正文" aria-label="复制当前版本正文">
              <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
            </button>
          </div>
        </div>
        ${versionBannerHtml}
        <div class="dp-paper-scroll" data-dp-paper-scroll>
          <div class="dp-doc-inner">
            <input type="text" class="dp-doc-title" id="directorPlanDraftTitle" value="${escapeHtml(draft.title || "")}" maxlength="80" placeholder="输入故事标题…" aria-label="故事标题"${busy ? " disabled" : ""}>
            <div class="dp-script-canvas${isEditMode ? " hidden" : ""}" data-dp-script-canvas>${canvasBodyHtml}</div>
            <textarea id="directorPlanDraftText" class="dp-raw-textarea${isEditMode ? "" : " hidden"}" rows="14" aria-label="故事正文" placeholder="输入或微调故事正文…"${busy ? " disabled" : ""}>${escapeHtml(draft.storyText || "")}</textarea>
          </div>

          <div class="dp-sel-popover hidden" data-dp-sel-popover role="dialog" aria-label="划词引用与行内修改">
            <div class="dp-sel-actions" data-dp-sel-actions>
              <button type="button" class="dp-sel-btn" data-dp-sel-add-quote>
                <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 10 4 15 9 20"/><path d="M20 4v7a4 4 0 0 1-4 4H4"/></svg>
                <span>添加到改稿</span>
              </button>
              <span class="dp-sel-sep" aria-hidden="true"></span>
              <button type="button" class="dp-sel-btn" data-dp-sel-inline-edit>
                <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg>
                <span>编辑</span>
              </button>
            </div>
            <form class="dp-sel-edit hidden" data-dp-sel-edit-form>
              <input type="text" data-dp-sel-edit-input maxlength="600" placeholder="这段怎么改？（如：这个设定不喜欢 / 台词收短）" autocomplete="off">
              <button type="button" class="dp-sel-cancel" data-dp-sel-cancel title="取消 (Esc)" aria-label="取消">×</button>
              <button type="submit" class="dp-sel-submit" data-dp-sel-edit-submit title="提交此段局部修改" aria-label="提交局部修改" disabled>
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>
              </button>
            </form>
          </div>
        </div>
      </div>

      <div class="dp-revise-dock${busy ? " is-busy" : ""}">
        <div class="dp-quote-tray${existingQuotes.length ? "" : " hidden"}" data-dp-quote-tray></div>
        <div class="dp-revise-row">
          <input type="text" id="directorPlanRevisionInput" class="dp-revise-input" placeholder="${busy ? "正在按你的意见局部精修成稿…" : "对全文或已引用片段提修改意见…（划选上方正文可精准引用）"}" maxlength="600" ${busy ? "disabled" : ""}>
          <button type="button" class="dp-dock-toggle dp-review-toggle ${finalReviewOn ? "is-on" : "is-off"}" data-dp-toggle-final-review aria-pressed="${finalReviewOn ? "true" : "false"}" title="控制改稿后是否自动由终审导演提炼戏眼并升级画面表现力" ${busy ? "disabled" : ""}>${finalReviewOn ? "终审：开" : "终审：关"}</button>
          ${busy
            ? `<button type="button" class="outline-button dp-stop-inline-btn" data-dp-stop-pending aria-label="停止改稿">■ 停止</button>`
            : `<button type="button" class="dp-revise-send" data-dp-revise-draft title="按意见改稿" aria-label="按意见改稿"><svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 13V3M3.5 7.5 8 3l4.5 4.5"/></svg></button>`}
        </div>
      </div>
    </div>

    <div class="dp-draft-sticky-bar" data-dp-draft-sticky-bar>
      <button type="button" class="dp-sticky-review-btn" data-dp-toggle-draft-sheet aria-expanded="${draftSheetOpen ? "true" : "false"}">
        <span class="dp-sticky-pill-row">${sidePill}</span>
        <span class="dp-sticky-meta-row"><span>${escapeHtml(stickyMetaText)}</span><span class="dp-sticky-chev" aria-hidden="true">⌃</span></span>
      </button>
      <button type="button" class="dp-sticky-cta" data-dp-adopt="start" ${canStartDirectly ? "" : "disabled"}>填入并拆镜头 →</button>
    </div>

    <div class="dp-sheet-backdrop${draftSheetOpen ? "" : " hidden"}" data-dp-close-draft-sheet aria-hidden="true"></div>
    <aside class="dp-draft-side${draftSheetOpen ? " is-mobile-open" : ""}">
      <div class="dp-mobile-sheet-handle" aria-hidden="true"></div>
      <div class="dp-sheet-head">
        <div>
          <span class="dp-sheet-mode">SLATE · 成稿审阅</span>
          <h4>成稿核对与送拍</h4>
        </div>
        <div class="dp-sheet-head-right">
          ${sidePill}
          <button type="button" class="dp-mobile-sheet-close" data-dp-close-draft-sheet aria-label="收起成稿审阅">×</button>
        </div>
      </div>
      ${sideTabsHtml}
      <div class="dp-sheet-scroll">
        ${suggestedUniverseHtml}
        <div class="dp-side-panel${hasAudit && activeSideTab !== "audit" ? " hidden" : ""}" data-dp-side-panel="audit">
          ${draft.styleBible?.title ? `<div class="dp-library-bible-badge is-draft">✓ 本稿已按圣经《${escapeHtml(draft.styleBible.title)}》生成</div>` : ""}
          ${auditCardHtml}
          ${libraryRefsHtml(draft.libraryRefs, draft.memeCandidateCount)}
        </div>
        <div class="dp-side-panel${hasAudit && activeSideTab !== "details" ? " hidden" : ""}" data-dp-side-panel="details">
          ${!hasAudit && draft.styleBible?.title ? `<div class="dp-library-bible-badge is-draft">✓ 本稿已按圣经《${escapeHtml(draft.styleBible.title)}》生成</div>` : ""}
          <section class="dp-sheet-sec">
            <h5>正文台词一览（采纳后逐字锁定）</h5>
            <ul class="dp-dlg-list">${dialogueHtml}</ul>
          </section>
          <section class="dp-sheet-sec">
            <h5>AI 自主补齐的关键细节</h5>
            <ul class="dp-draft-bullets">${filledHtml}</ul>
          </section>
          ${notesHtml ? `<section class="dp-sheet-sec"><h5>编剧说明</h5><ul class="dp-draft-bullets">${notesHtml}</ul></section>` : ""}
          ${!hasAudit ? libraryRefsHtml(draft.libraryRefs, draft.memeCandidateCount) : ""}
        </div>
      </div>
      <div class="dp-draft-adopt">
        <button type="button" class="outline-button dp-adopt-fill-btn" data-dp-adopt="fill" ${!normalized || overLimit || busy ? "disabled" : ""}>仅填入左侧故事正文</button>
        <button type="button" class="dp-slate-cta is-payoff" data-dp-adopt="start" ${canStartDirectly ? "" : "disabled"}>
          <span class="dp-cta-copy">
            <strong class="dp-cta-title">填入并开始拆镜头</strong>
            <small class="dp-cta-sub">建 Run、签发边界并生成完整剧情</small>
          </span>
          <span class="dp-cta-arrow" aria-hidden="true">→</span>
        </button>
      </div>
    </aside>
  </div>`;

  const trayEl = el.querySelector?.("[data-dp-quote-tray]");
  if (trayEl) renderDirectorPlanDraftQuotes(trayEl, controller, busy);
}

function beatStatusText(status) {
  return ({ confirmed: "已定", delegated: "AI定", proposed: "建议", open: "待定" })[status] || status;
}

export function extractDisplayFixedName(fixedCharacter = "") {
  const raw = String(fixedCharacter || "").trim();
  if (!raw) return "";
  const first = raw.split(/[\n，,。；;：:（(]/u)[0]?.trim() || "";
  return first.slice(0, 20);
}

function truncate(text, max) {
  const value = String(text || "").trim();
  return value.length > max ? `${value.slice(0, Math.max(0, max - 1))}…` : value;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
