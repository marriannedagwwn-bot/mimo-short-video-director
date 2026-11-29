// 参考片仿写接进 AI 导演（2026-10-24）的页面渲染：只拼 HTML 字符串，不碰状态、不发请求；接线在 app.js。
// 设计见 docs/reference-rewrite-2026-10-24.md。

/** AI 导演第一步「去配乐与转写」的结果卡：处理参数一行，转写稿默认折起来。 */
export function sourceTranscriptCardHtml(transcript, { escape, header }) {
  if (!transcript) return "";
  const meta = transcript.demo
    ? "演示模式：没有做去配乐和转写"
    : transcript.hasAudio === false
      ? "这支参考视频没有音轨"
      : [
        transcript.separator === "bandit-v2-multi" ? "Bandit v2 Multi 去配乐" : "",
        transcript.voiceRecovery === "mel-roformer-kim-vocal-2" ? "Mel-RoFormer 捞回叫声" : "",
        transcript.whisperModel ? `${transcript.whisperEngine === "mlx-whisper" ? "mlx-whisper" : "whisper"} ${transcript.whisperModel} 转写` : ""
      ].filter(Boolean).join(" · ");
  return `${header}
    <p class="source-transcript-meta">${escape(meta)}。转写不标说话人，有同音错字和编出来的句子；分析、还原和主题变体都把它当台词稿参考，以画面为准。</p>
    <details class="source-transcript-text"><summary>看转写稿</summary><pre>${escape(transcript.text || "")}</pre></details>`;
}

/** 剧本格式的主题变体上方：原片拆解（概要、台词表、好看在哪）。 */
export function scriptVariantOriginalHtml(themeVariants, { escape }) {
  const original = themeVariants?.original || {};
  const dialogue = Array.isArray(original.dialogue) ? original.dialogue : [];
  const strengths = Array.isArray(original.strengths) ? original.strengths : [];
  const model = themeVariants?.model || {};
  const meta = [
    model.provider,
    model.model,
    model.effort ? `effort ${model.effort}` : "",
    model.thinkingLevel ? `推理 ${model.thinkingLevel}` : "",
    model.providerCalls > 1 ? `第 ${model.providerCalls} 次调用的结果` : ""
  ].filter(Boolean).map(escape).join(" · ");
  return `<div class="script-variant-original">
    <h4>原片拆解</h4>
    <p class="script-variant-summary">${escape(original.summary)}</p>
    <details class="script-variant-dialogue">
      <summary>台词（${dialogue.length} 句）</summary>
      <table>
        <thead><tr><th>时间</th><th>谁</th><th>台词</th><th>画面</th></tr></thead>
        <tbody>${dialogue.map((row) => `<tr><td>${escape(row.time)}</td><td>${escape(row.speaker)}</td><td>${escape(row.line)}</td><td>${escape(row.picture)}</td></tr>`).join("")}</tbody>
      </table>
    </details>
    <h4>原片好看在哪</h4>
    <ul>${strengths.map((item) => `<li>${escape(item)}</li>`).join("")}</ul>
    ${meta ? `<small class="script-variant-model">${meta}</small>` : ""}
  </div>`;
}

/** 剧本格式的变体卡：标题、方向、概要，「看剧本」展开，按钮进分场页。topMeta 是 app.js 拼好的配乐状态（开关在分场页）。 */
export function scriptVariantCardsHtml(themeVariants, { escape, regenerating = false, topMeta = () => "" }) {
  const variants = Array.isArray(themeVariants?.variants) ? themeVariants.variants : [];
  return `<div class="variant-grid">${variants.map((variant) => `<div class="variant script-variant">
      <div class="variant-top">
        <div><span class="variant-number">${escape(variant.id)} · SCRIPT</span><h4>${escape(variant.title)}</h4></div>
        <div class="variant-top-meta">${topMeta(variant)}</div>
      </div>
      <p class="variant-hook">${escape(variant.direction)}</p>
      <p class="variant-logline">${escape(variant.summary)}</p>
      <details class="script-variant-script"><summary>看剧本</summary><pre>${escape(variant.script)}</pre></details>
      <button class="outline-button variant-story-button" type="button" data-story-variant="${escape(variant.id)}"${regenerating ? " disabled" : ""}>拆成完整剧情 →</button>
    </div>`).join("")}</div>
    <div class="script-variant-footer">
      <button class="outline-button" type="button" data-script-variants-download>下载剧本（Markdown）</button>
    </div>`;
}

/** 分场页左侧：选中的那篇剧本。默认只显示 3 行路线摘要与两个互斥折叠按钮。 */
export function scriptVariantSummaryHtml(variant, { escape, activeTab = null } = {}) {
  const tab = activeTab === "synopsis" || activeTab === "script" ? activeTab : null;
  const direction = variant.direction || "";
  const summary = variant.summary || "";
  const brief = direction || summary;
  const hasSynopsis = Boolean(direction || summary);
  const synopsisOpen = hasSynopsis && tab === "synopsis";
  const scriptOpen = tab === "script";
  return `
    <span class="variant-number">${escape(variant.id)} · SCRIPT</span>
    <h3>${escape(variant.title)}</h3>
    ${brief ? `<p class="script-variant-brief${synopsisOpen ? " hidden" : ""}" data-script-summary-brief>${escape(brief)}</p>` : ""}
    <div class="script-variant-fold-group" data-script-summary-folds>
      <div class="script-variant-folds">
        ${hasSynopsis ? `<button class="script-fold-pill${synopsisOpen ? " is-open" : ""}" type="button" data-script-summary-tab="synopsis" aria-expanded="${synopsisOpen ? "true" : "false"}">${synopsisOpen ? "▾ 收起剧情梗概" : "▸ 展开剧情梗概"}</button>` : ""}
        <button class="script-fold-pill${scriptOpen ? " is-open" : ""}" type="button" data-script-summary-tab="script" aria-expanded="${scriptOpen ? "true" : "false"}">${scriptOpen ? "▾ 收起剧本" : "▸ 看剧本"}</button>
      </div>
      ${hasSynopsis ? `<div class="script-fold-panel${synopsisOpen ? "" : " hidden"}" data-script-summary-panel="synopsis">${direction ? `<p class="fold-lead">${escape(direction)}</p>` : ""}${summary ? `<p class="fold-detail">${escape(summary)}</p>` : ""}</div>` : ""}
      <div class="script-fold-panel${scriptOpen ? "" : " hidden"}" data-script-summary-panel="script"><pre>${escape(variant.script || "")}</pre></div>
    </div>`;
}

/** 切换分场页「剧情梗概 / 看剧本」折叠面板：互斥展开，点已展开项则收起。 */
export function toggleScriptVariantSummaryFold(container, tab) {
  if (!container || (tab !== "synopsis" && tab !== "script")) return null;
  const clicked = container.querySelector(`[data-script-summary-tab="${tab}"]`);
  if (!clicked) return null;
  const nextTab = clicked.getAttribute("aria-expanded") === "true" ? null : tab;
  for (const button of container.querySelectorAll("[data-script-summary-tab]")) {
    const name = button.dataset?.scriptSummaryTab ?? button.getAttribute("data-script-summary-tab");
    const open = name === nextTab;
    button.classList.toggle("is-open", open);
    button.setAttribute("aria-expanded", open ? "true" : "false");
    button.textContent = name === "synopsis"
      ? (open ? "▾ 收起剧情梗概" : "▸ 展开剧情梗概")
      : (open ? "▾ 收起剧本" : "▸ 看剧本");
  }
  for (const panel of container.querySelectorAll("[data-script-summary-panel]")) {
    const name = panel.dataset?.scriptSummaryPanel ?? panel.getAttribute("data-script-summary-panel");
    panel.classList.toggle("hidden", name !== nextTab);
  }
  const brief = container.querySelector("[data-script-summary-brief]");
  if (brief) brief.classList.toggle("hidden", nextTab === "synopsis");
  return nextTab;
}

/**
 * 时间轴采样最后一张缩略图上的「+N」：主题变体那一步给模型看的帧比页面显示的多 N 张。
 * total 是模型看的总帧数，shown 是页面显示的张数。不多就不显示。
 */
export function frameStripMoreHtml({ total, shown, fps, escape }) {
  const extra = Math.max(0, Math.round(Number(total) || 0) - Math.round(Number(shown) || 0));
  if (!extra) return "";
  return `<span class="frame-more" title="${escape(`主题变体这一步会看 ${total} 帧（每秒 ${fps} 帧）`)}">+${escape(extra)}</span>`;
}
