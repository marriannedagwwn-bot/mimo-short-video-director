// FULL STORY 导演台本视图（2026-11-28）：
// - 顶部台本头（标题、秒/场标尺、画面shape提示）+ 非对称引导区（前提 + 主角/对白规则）
// - 下划线标签切换：分场剧本 / 角色设定 / 剧情梗概 / 关键道具（旧结构另附节拍与制作）
// - 仅做纯 HTML 拼装与标签切换，不触碰业务数据或 Run 状态。

function formatSceneDisplayNumber(sceneId) {
  const text = String(sceneId || "").trim();
  const match = /^[sS](\d+)$/u.exec(text);
  if (match) return match[1].padStart(2, "0");
  return text || "—";
}

function formatDialogueLine(line, escape) {
  const text = String(line || "").trim();
  if (!text) return "";
  if (/^[「“"]/u.test(text)) return escape(text);
  return `「${escape(text)}」`;
}

function normalizeTraitList(items) {
  const list = [];
  for (const entry of [items].flat()) {
    const raw = String(entry ?? "").trim();
    if (!raw) continue;
    // 一条里若用顿号串了多个短特质且整体不长，拆成干净的性格小胶囊。
    if (raw.includes("、") && raw.length <= 28) {
      for (const part of raw.split("、")) {
        const trimmed = part.trim();
        if (trimmed) list.push(trimmed);
      }
    } else {
      list.push(raw);
    }
  }
  return list;
}

function renderScenesHtml(scenes, { escape, narrativeStory }) {
  return `<div class="dossier-scenes">${scenes.map((scene) => {
    const num = formatSceneDisplayNumber(scene.sceneId);
    const castText = Array.isArray(scene.characters) && scene.characters.length
      ? scene.characters.map(escape).join(" · ")
      : "无人出镜";
    const dialogueItems = Array.isArray(scene.dialogue) ? scene.dialogue : [];
    const dialogueHtml = dialogueItems.length
      ? `<div class="dossier-dialogue">${dialogueItems.map((item) => {
          const speaker = escape(item.speaker || "角色");
          const line = formatDialogueLine(item.line || "", escape);
          const subtext = item.deliveryOrSubtext
            ? `<small class="dossier-dialogue-sub">（${escape(item.deliveryOrSubtext)}）</small>`
            : "";
          return `<span><b>${speaker}</b>${line}${subtext}</span>`;
        }).join("")}</div>`
      : `<p class="dossier-dialogue-empty">无对白，以动作和声画推进</p>`;
    const footParts = [
      scene.shotAndSound ? `<span><b>${narrativeStory ? "声音" : "镜头/声音"}</b>${escape(scene.shotAndSound)}</span>` : "",
      scene.dramaticFunction ? `<span><b>功能</b>${escape(scene.dramaticFunction)}</span>` : "",
      scene.shootingNotes ? `<span><b>${narrativeStory ? "剧情备注" : "拍摄备注"}</b>${escape(scene.shootingNotes)}</span>` : ""
    ].filter(Boolean).join("");
    return `<div class="dossier-scene">
      <div class="dossier-scene-rail">
        <span class="dossier-scene-num">${escape(num)}</span>
        <span class="dossier-scene-time">${escape(scene.timeRange || "")}</span>
      </div>
      <div class="dossier-scene-body">
        <div class="dossier-scene-head">
          <div class="dossier-scene-heading">
            <span class="dossier-scene-loc">${escape(scene.location || "未标地点")}</span>
            <span class="dossier-scene-cast">${castText}</span>
          </div>
          ${scene.emotionNode ? `<span class="dossier-scene-emotion">${escape(scene.emotionNode)}</span>` : ""}
        </div>
        <p class="dossier-scene-action">${escape(scene.visibleAction || "")}</p>
        ${dialogueHtml}
        ${footParts ? `<div class="dossier-scene-foot">${footParts}</div>` : ""}
      </div>
    </div>`;
  }).join("")}</div>`;
}

function renderCastHtml(supporting, { escape, dotList }) {
  return `<div class="dossier-cast-list">${supporting.map((row, idx) => {
    const traits = normalizeTraitList(row.personalityFacts);
    const appearanceHtml = dotList(row.appearanceFacts, escape);
    const speechHtml = dotList(row.speechRules, escape);
    return `<div class="dossier-cast-row">
      <div class="dossier-cast-plate">
        <span class="dossier-cast-index">CAST ${String(idx + 1).padStart(2, "0")}</span>
        <h4 class="dossier-cast-name">${escape(row.name || "未命名角色")}</h4>
        ${row.identity ? `<p class="dossier-cast-identity">${escape(row.identity)}</p>` : ""}
        ${traits.length ? `<div class="dossier-cast-traits">${traits.map((t) => `<span class="dossier-trait-tag">${escape(t)}</span>`).join("")}</div>` : ""}
      </div>
      <div class="dossier-cast-body">
        <div class="dossier-cast-narrative">
          <div>
            <span class="dossier-field-k">与主角</span>
            <p class="dossier-field-v">${escape(row.relationshipToProtagonist || "未说明")}</p>
          </div>
          <div>
            <span class="dossier-field-k">剧情作用</span>
            <p class="dossier-field-v">${escape(row.storyRole || "未说明")}</p>
          </div>
        </div>
        ${appearanceHtml
          ? `<div class="dossier-cast-appearance"><b class="dossier-inline-k">外观</b>${appearanceHtml}</div>`
          : `<div class="dossier-cast-appearance is-empty"><b class="dossier-inline-k">外观</b>外观未指定，将在分镜阶段设计</div>`}
        ${speechHtml ? `<div class="dossier-cast-speech"><b class="dossier-inline-k">说话</b>${speechHtml}</div>` : ""}
      </div>
    </div>`;
  }).join("")}</div>`;
}

function renderPropsHtml(keyProps, { escape, narrativeStory }) {
  return `<div class="dossier-props-list">${keyProps.map((item, idx) => `<div class="dossier-prop-row">
    <div class="dossier-prop-plate">
      <span class="dossier-cast-index">PROP ${String(idx + 1).padStart(2, "0")}</span>
      <strong class="dossier-prop-name">${escape(item.prop || "未命名道具")}</strong>
    </div>
    <div class="dossier-prop-body">
      <div><span class="dossier-field-k">剧情作用</span><p class="dossier-field-v">${escape(item.storyFunction || "未说明")}</p></div>
      <div><span class="dossier-field-k">视觉呈现</span><p class="dossier-field-v">${escape(item.visualUse || "未说明")}</p></div>
      ${narrativeStory || !item.avoidSimilarityNote ? "" : `<div><span class="dossier-field-k">避相似</span><p class="dossier-field-v">${escape(item.avoidSimilarityNote)}</p></div>`}
    </div>
  </div>`).join("")}</div>`;
}

function renderLegacyPlanHtml(data, { escape, block, cell }) {
  return `${block("剧情节拍", `<div class="beat-list">${(data.beatSheet || []).map((beat) => `<div class="beat"><strong>${escape(beat.timeRange)} · ${escape(beat.emotion)}</strong><p>${escape(beat.storyAction)}<br><b>功能：</b>${escape(beat.dramaticFunction)}<br><b>保留价值：</b>${escape(beat.retainedValueFromBrief)}</p></div>`).join("")}</div>`)}
    ${block("拍摄计划", `<div class="rule-list">${(data.shootingPlan || []).map((item) => `<div class="rule"><strong>${escape(item.unit)}</strong><p>${escape(item.setup)}<br><b>必拍：</b>${escape(item.mustCapture)}<br><b>执行：</b>${escape(item.practicalNote)}</p></div>`).join("")}</div>`)}
    ${block("体验保真", `<div class="data-grid">
      ${cell("定位", data.experienceFidelity?.positioning)}${cell("受众", data.experienceFidelity?.audience)}${cell("情绪", data.experienceFidelity?.emotion)}
      ${cell("驱动力", data.experienceFidelity?.plotDriver)}${cell("高价值桥段", data.experienceFidelity?.highValueBeats)}${cell("改写证明", data.transformationProof?.changedVisualExpression)}
    </div>`)}
    <div class="warning-box"><b>连续性检查：</b> ${escape(Object.values(data.continuityAndSafetyCheck || {}).filter(Boolean).join("；")) || "已通过结构校验"}</div>`;
}

export function fullStoryDossierHtml(data, {
  escape,
  dotList,
  joinParts,
  cell,
  block,
  uncertainties,
  narrativeStory = true,
  storySource = false,
  noQualityReview = false,
  fullStoryLabel = "完整剧情",
  shapeWarnings = [],
  activeTab = "scenes"
} = {}) {
  const scenes = Array.isArray(data?.sceneScript) ? data.sceneScript : [];
  const supporting = Array.isArray(data?.characterBible?.supportingCharacters) ? data.characterBible.supportingCharacters : [];
  const keyProps = Array.isArray(data?.keyProps) ? data.keyProps : [];
  const synopsis = String(data?.shootingSynopsis || "").trim();

  const tabs = [
    { id: "scenes", label: storySource ? "可翻拍镜头（按原文分场）" : "分场剧本", count: scenes.length },
    ...(supporting.length ? [{ id: "cast", label: "角色设定", count: supporting.length }] : []),
    ...(synopsis ? [{ id: "synopsis", label: "剧情梗概", count: null }] : []),
    ...(keyProps.length ? [{ id: "props", label: "关键道具", count: keyProps.length }] : []),
    ...(!narrativeStory ? [{ id: "legacyPlan", label: "节拍与制作", count: null }] : [])
  ];
  const selectedTab = tabs.some((tab) => tab.id === activeTab) ? activeTab : "scenes";

  const warningsHtml = shapeWarnings.length
    ? `<div class="dossier-warnings">${shapeWarnings.map((w) => `<span class="shape-warning dossier-warn-pill" title="${escape(w.detail)}">⚠ ${escape(w.label)}</span>`).join("")}</div>`
    : "";

  const protagonistText = data?.characterBible?.protagonist?.identity || data?.characterBible?.protagonist?.name || "待确认";
  const careText = data?.characterBible?.careRecipient
    ? joinParts(data.characterBible.careRecipient, ["identity", "implicitNeed"])
    : "";
  const speechRuleText = data?.dialogueStyleGuide?.protagonistSpeechRule || data?.characterBible?.protagonist?.speechRules || "按场次对白执行";

  const panels = [
    `<section class="dossier-panel${selectedTab === "scenes" ? "" : " hidden"}" data-dossier-panel="scenes">${renderScenesHtml(scenes, { escape, narrativeStory })}</section>`,
    supporting.length
      ? `<section class="dossier-panel${selectedTab === "cast" ? "" : " hidden"}" data-dossier-panel="cast">${renderCastHtml(supporting, { escape, dotList })}</section>`
      : "",
    synopsis
      ? `<section class="dossier-panel${selectedTab === "synopsis" ? "" : " hidden"}" data-dossier-panel="synopsis"><div class="dossier-synopsis"><p>${escape(synopsis)}</p></div></section>`
      : "",
    keyProps.length
      ? `<section class="dossier-panel${selectedTab === "props" ? "" : " hidden"}" data-dossier-panel="props">${renderPropsHtml(keyProps, { escape, narrativeStory })}</section>`
      : "",
    !narrativeStory
      ? `<section class="dossier-panel${selectedTab === "legacyPlan" ? "" : " hidden"}" data-dossier-panel="legacyPlan">${renderLegacyPlanHtml(data, { escape, block, cell })}</section>`
      : ""
  ].filter(Boolean).join("");

  return `<header class="dossier-head">
      <div>
        <p class="dossier-eyebrow">${storySource ? "SHOTS · 可翻拍镜头" : "FULL STORY · 导演台本"}</p>
        <h3 class="dossier-title">${escape(data?.title || fullStoryLabel)}</h3>
      </div>
      <div class="dossier-stats">
        <div class="dossier-metrics">
          <span class="dossier-metric"><strong>${escape(data?.targetDurationSeconds || 60)}</strong><small>秒</small></span>
          <span class="dossier-metric-sep" aria-hidden="true"></span>
          <span class="dossier-metric"><strong>${scenes.length}</strong><small>场</small></span>
        </div>
        ${warningsHtml}
      </div>
    </header>
    <section class="dossier-lead">
      <p class="dossier-premise">${escape(data?.oneLinePremise || synopsis)}</p>
      <div class="dossier-rules">
        <div>
          <span class="dossier-rule-label">主角锁定</span>
          <strong class="dossier-rule-val">${escape(protagonistText)}</strong>
        </div>
        ${careText ? `<div><span class="dossier-rule-label">被关爱对象</span><span class="dossier-rule-val is-text">${escape(careText)}</span></div>` : ""}
        <div>
          <span class="dossier-rule-label">对白规则</span>
          <span class="dossier-rule-val is-text">${escape(speechRuleText)}</span>
        </div>
      </div>
    </section>
    <nav class="dossier-tabs" role="tablist" aria-label="剧情内容视图">
      ${tabs.map((tab) => {
        const active = tab.id === selectedTab;
        return `<button class="dossier-tab${active ? " is-active" : ""}" type="button" role="tab" data-dossier-tab="${tab.id}" aria-selected="${active ? "true" : "false"}">${escape(tab.label)}${tab.count != null ? ` <span class="dossier-tab-count">${tab.count}</span>` : ""}</button>`;
      }).join("")}
    </nav>
    ${panels}
    ${uncertainties(data?.uncertainties)}
    ${noQualityReview ? "" : `<div class="story-review">
      <button type="button" class="outline-button" data-story-review>检查剧情硬伤</button>
      <span class="story-review-hint">核对候选承诺有没有演出来，并做编辑诊断。可以勾选问题生成局部修改——看过对照、点「采纳」之前不会改动剧情。</span>
      <div class="story-review-body" data-story-review-body></div>
    </div>`}`;
}

export function switchFullStoryDossierTab(container, tab) {
  if (!container || !tab) return null;
  const targetButton = container.querySelector(`[data-dossier-tab="${tab}"]`);
  if (!targetButton) return null;
  for (const button of container.querySelectorAll("[data-dossier-tab]")) {
    const name = button.dataset?.dossierTab ?? button.getAttribute("data-dossier-tab");
    const open = name === tab;
    button.classList.toggle("is-active", open);
    button.setAttribute("aria-selected", open ? "true" : "false");
  }
  for (const panel of container.querySelectorAll("[data-dossier-panel]")) {
    const name = panel.dataset?.dossierPanel ?? panel.getAttribute("data-dossier-panel");
    panel.classList.toggle("hidden", name !== tab);
  }
  return tab;
}
