// 故事规划成稿画布（2026-12-07）：分场剧本解析、初稿/精修终稿轻量 Diff 与 ChatGPT 风格划词双态浮层。
// 零浏览器存储依赖，纯函数解析与 Diff 可直接在 Node 单测中验证。

const SCENE_HEADING_RE = /^\*{0,2}(?:第\s*)?(\d+)(?:\s*场)?[\s　]+(.+?)(?:[\s　]*[（(]([^）)]+)[）)])?\*{0,2}$/u;

export function parseDraftScriptSections(storyText = "") {
  const lines = String(storyText || "").replace(/\r\n?/gu, "\n").split("\n");
  const sections = [];
  let current = { index: 0, num: "", meta: "", time: "", label: "", rawHeading: "", blocks: [] };

  const pushCurrent = () => {
    if (current.num || current.blocks.length) {
      sections.push(current);
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const looksLikeHeading = (/^\*\*.+\*\*$/u.test(line) || /^#{1,3}\s+/u.test(line) || /^第\s*\d+\s*场/u.test(line));
    const strippedHeading = line.replace(/^#{1,3}\s+/u, "").trim();
    const sceneMatch = looksLikeHeading ? SCENE_HEADING_RE.exec(strippedHeading) : null;

    if (sceneMatch) {
      pushCurrent();
      const num = sceneMatch[1];
      const meta = sceneMatch[2].replace(/[\s　]+/gu, " · ").replace(/\*\*$/u, "").trim();
      const time = String(sceneMatch[3] || "").trim();
      current = {
        index: sections.length + 1,
        num,
        meta,
        time,
        label: `第 ${num} 场`,
        rawHeading: line,
        blocks: []
      };
      continue;
    }

    if (line.startsWith(">")) {
      const content = line.replace(/^>+\s*/u, "").trim();
      if (!content) continue;
      const colonIdx = content.search(/[:：]/u);
      if (colonIdx > 0 && colonIdx <= 16) {
        current.blocks.push({
          type: "dialogue",
          speaker: content.slice(0, colonIdx).trim(),
          line: content.slice(colonIdx + 1).trim(),
          raw: content
        });
      } else {
        current.blocks.push({ type: "dialogue", speaker: "", line: content, raw: content });
      }
      continue;
    }

    current.blocks.push({ type: "para", text: line, raw: line });
  }

  pushCurrent();
  return sections;
}

export function renderDraftScriptHtml(storyText = "") {
  const sections = parseDraftScriptSections(storyText);
  if (!sections.length) {
    return `<p class="dp-canvas-empty">暂无正文内容，可切换「手改原文」输入或重新生成成稿。</p>`;
  }
  return sections.map((sec) => {
    const sceneLabel = sec.label || "";
    const scenePlain = sec.blocks.map((b) => (b.type === "dialogue" ? b.raw : b.text)).join(" ").slice(0, 260);
    const headHtml = sec.num
      ? `<div class="dp-scene-head">
          <div class="dp-scene-head-left">
            <span class="dp-scene-num">第 ${escapeHtml(sec.num)} 场</span>
            <span class="dp-scene-meta">${escapeHtml(sec.meta)}</span>
          </div>
          <div class="dp-scene-head-right">
            ${sec.time ? `<span class="dp-scene-time">${escapeHtml(sec.time)}</span>` : ""}
            <button type="button" class="dp-scene-quote-btn" data-dp-quote-scene="${escapeHtml(sceneLabel)}" data-dp-quote-text="${escapeHtml(scenePlain)}">引用整场</button>
          </div>
        </div>`
      : "";
    const bodyHtml = sec.blocks.map((block) => {
      if (block.type === "dialogue") {
        return `<div class="dp-canvas-dialogue" data-scene="${escapeHtml(sceneLabel)}">${block.speaker ? `<b>${escapeHtml(block.speaker)}：</b>` : ""}<span>${formatInlineMarkup(block.line)}</span></div>`;
      }
      return `<p class="dp-canvas-para" data-scene="${escapeHtml(sceneLabel)}">${formatInlineMarkup(block.text)}</p>`;
    }).join("");
    return `<section class="dp-scene-block" data-scene="${escapeHtml(sceneLabel)}">${headHtml}${bodyHtml}</section>`;
  }).join("");
}

function flattenForDiff(storyText = "") {
  const sections = parseDraftScriptSections(storyText);
  const items = [];
  for (const sec of sections) {
    if (sec.num) {
      items.push({
        type: "heading",
        num: sec.num,
        meta: sec.meta,
        time: sec.time,
        scene: sec.label,
        key: `H:${sec.num}:${sec.meta}`,
        text: `第 ${sec.num} 场 ${sec.meta}${sec.time ? ` （${sec.time}）` : ""}`
      });
    }
    for (const block of sec.blocks) {
      items.push({
        type: block.type,
        speaker: block.speaker || "",
        line: block.line || "",
        scene: sec.label || "",
        key: `${block.type}:${block.raw}`,
        text: block.raw
      });
    }
  }
  return items;
}

function lcsDiff(oldList, newList, equals) {
  const n = oldList.length;
  const m = newList.length;
  if (n * m > 40000) {
    return [
      ...oldList.map((item) => ({ op: "del", oldItem: item })),
      ...newList.map((item) => ({ op: "add", newItem: item }))
    ];
  }
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      if (equals(oldList[i], newList[j])) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (equals(oldList[i], newList[j])) {
      ops.push({ op: "eq", oldItem: oldList[i], newItem: newList[j] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ op: "del", oldItem: oldList[i] });
      i += 1;
    } else {
      ops.push({ op: "add", newItem: newList[j] });
      j += 1;
    }
  }
  while (i < n) ops.push({ op: "del", oldItem: oldList[i++] });
  while (j < m) ops.push({ op: "add", newItem: newList[j++] });
  return ops;
}

function tokenizeSentence(text = "") {
  const raw = String(text || "");
  if (!raw) return [];
  // 按中文标点与英文词边界切分，短句内再按小段切，兼顾精度与性能
  const chunks = raw.match(/[^，。！？；：、,.!?;:\s]+|[，。！？；：、,.!?;:\s]+/gu) || [raw];
  if (chunks.length <= 2 && raw.length <= 160) {
    return Array.from(raw);
  }
  const tokens = [];
  for (const chunk of chunks) {
    if (chunk.length > 12 && !/^[A-Za-z0-9]+$/u.test(chunk)) {
      for (let idx = 0; idx < chunk.length; idx += 2) {
        tokens.push(chunk.slice(idx, idx + 2));
      }
    } else {
      tokens.push(chunk);
    }
  }
  return tokens;
}

function diffInlineTokens(oldText, newText) {
  const oldTokens = tokenizeSentence(oldText);
  const newTokens = tokenizeSentence(newText);
  const ops = lcsDiff(oldTokens, newTokens, (a, b) => a === b);
  const merged = [];
  for (const step of ops) {
    const val = step.op === "del" ? step.oldItem : step.newItem;
    const prev = merged.at(-1);
    if (prev && prev.op === step.op) {
      prev.text += val;
    } else {
      merged.push({ op: step.op, text: val });
    }
  }
  return merged;
}

function similarityScore(a, b) {
  const setA = new Set(Array.from(String(a || "")));
  const setB = new Set(Array.from(String(b || "")));
  if (!setA.size || !setB.size) return 0;
  let shared = 0;
  for (const ch of setA) {
    if (setB.has(ch)) shared += 1;
  }
  return (2 * shared) / (setA.size + setB.size);
}

export function computeDraftDiffModel(initialText = "", polishedText = "") {
  const oldBlocks = flattenForDiff(initialText);
  const newBlocks = flattenForDiff(polishedText);
  const rawOps = lcsDiff(oldBlocks, newBlocks, (a, b) => a.type === b.type && a.key === b.key);

  const entries = [];
  let changedCount = 0;
  let i = 0;
  while (i < rawOps.length) {
    if (rawOps[i].op === "eq") {
      entries.push({ kind: "eq", item: rawOps[i].newItem, oldItem: rawOps[i].oldItem });
      i += 1;
      continue;
    }
    const dels = [];
    const adds = [];
    while (i < rawOps.length && rawOps[i].op !== "eq") {
      if (rawOps[i].op === "del") dels.push(rawOps[i].oldItem);
      else adds.push(rawOps[i].newItem);
      i += 1;
    }
    const usedAdds = new Set();
    for (const delItem of dels) {
      let bestIdx = -1;
      let bestScore = 0.28;
      for (let k = 0; k < adds.length; k += 1) {
        if (usedAdds.has(k)) continue;
        if (adds[k].type !== delItem.type) continue;
        const score = delItem.type === "heading" && delItem.num === adds[k].num
          ? 0.9
          : similarityScore(delItem.text, adds[k].text);
        if (score > bestScore) {
          bestScore = score;
          bestIdx = k;
        }
      }
      if (bestIdx >= 0) {
        usedAdds.add(bestIdx);
        const addItem = adds[bestIdx];
        changedCount += 1;
        entries.push({
          kind: "replace",
          oldItem: delItem,
          newItem: addItem,
          tokens: diffInlineTokens(delItem.text, addItem.text)
        });
      } else {
        changedCount += 1;
        entries.push({ kind: "del", oldItem: delItem });
      }
    }
    for (let k = 0; k < adds.length; k += 1) {
      if (!usedAdds.has(k)) {
        changedCount += 1;
        entries.push({ kind: "add", newItem: adds[k] });
      }
    }
  }

  return {
    entries,
    changedCount,
    charDelta: String(polishedText || "").length - String(initialText || "").length
  };
}

export function renderDraftDiffHtml(initialText = "", polishedText = "") {
  const model = computeDraftDiffModel(initialText, polishedText);
  if (!model.entries.length) {
    return {
      html: `<p class="dp-canvas-empty">暂无可对比的正文内容。</p>`,
      changedCount: 0,
      charDelta: 0
    };
  }
  const html = model.entries.map((entry) => {
    if (entry.kind === "eq") {
      return renderDiffBlockItem(entry.item, "eq");
    }
    if (entry.kind === "del") {
      return renderDiffBlockItem(entry.oldItem, "del");
    }
    if (entry.kind === "add") {
      return renderDiffBlockItem(entry.newItem, "add");
    }
    const { oldItem, newItem, tokens } = entry;
    if (newItem.type === "heading") {
      const timeChanged = oldItem.time !== newItem.time;
      const timeHtml = timeChanged
        ? `<span class="dp-scene-time">${oldItem.time ? `<span class="dp-diff-del" data-diff-origin="initial">${escapeHtml(oldItem.time)}</span> → ` : ""}<span class="dp-diff-add" data-diff-origin="polished">${escapeHtml(newItem.time || "无时长")}</span></span>`
        : (newItem.time ? `<span class="dp-scene-time">${escapeHtml(newItem.time)}</span>` : "");
      return `<div class="dp-scene-head dp-diff-heading" data-scene="${escapeHtml(newItem.scene)}">
        <div class="dp-scene-head-left">
          <span class="dp-scene-num">第 ${escapeHtml(newItem.num)} 场</span>
          <span class="dp-scene-meta">${escapeHtml(newItem.meta)}</span>
        </div>
        <div class="dp-scene-head-right">${timeHtml}</div>
      </div>`;
    }
    const inlineHtml = tokens.map((tok) => {
      if (tok.op === "del") return `<span class="dp-diff-del" data-diff-origin="initial">${escapeHtml(tok.text)}</span>`;
      if (tok.op === "add") return `<span class="dp-diff-add" data-diff-origin="polished">${escapeHtml(tok.text)}</span>`;
      return escapeHtml(tok.text);
    }).join("");
    if (newItem.type === "dialogue") {
      return `<div class="dp-canvas-dialogue dp-diff-row" data-scene="${escapeHtml(newItem.scene)}">${inlineHtml}</div>`;
    }
    return `<p class="dp-canvas-para dp-diff-row" data-scene="${escapeHtml(newItem.scene)}">${inlineHtml}</p>`;
  }).join("");

  return {
    html,
    changedCount: model.changedCount,
    charDelta: model.charDelta
  };
}

function renderDiffBlockItem(item, kind) {
  if (item.type === "heading") {
    const cls = kind === "del" ? " dp-diff-block-del" : kind === "add" ? " dp-diff-block-add" : "";
    const origin = kind === "del" ? ' data-diff-origin="initial"' : kind === "add" ? ' data-diff-origin="polished"' : "";
    return `<div class="dp-scene-head${cls}" data-scene="${escapeHtml(item.scene)}"${origin}>
      <div class="dp-scene-head-left">
        <span class="dp-scene-num">第 ${escapeHtml(item.num)} 场</span>
        <span class="dp-scene-meta">${escapeHtml(item.meta)}</span>
      </div>
      <div class="dp-scene-head-right">${item.time ? `<span class="dp-scene-time">${escapeHtml(item.time)}</span>` : ""}</div>
    </div>`;
  }
  const inner = item.type === "dialogue" && kind === "eq"
    ? `${item.speaker ? `<b>${escapeHtml(item.speaker)}：</b>` : ""}<span>${formatInlineMarkup(item.line)}</span>`
    : kind === "del"
      ? `<span class="dp-diff-del" data-diff-origin="initial">${escapeHtml(item.text)}</span>`
      : kind === "add"
        ? `<span class="dp-diff-add" data-diff-origin="polished">${escapeHtml(item.text)}</span>`
        : formatInlineMarkup(item.text);

  if (item.type === "dialogue") {
    return `<div class="dp-canvas-dialogue" data-scene="${escapeHtml(item.scene)}">${inner}</div>`;
  }
  return `<p class="dp-canvas-para" data-scene="${escapeHtml(item.scene)}">${inner}</p>`;
}

/**
 * ChatGPT 风格划词双态浮层控制器：
 * 状态 A（拖选后）：「添加到改稿」|「编辑」
 * 状态 B（点编辑）：原地展开为圆角行内改稿输入框，并用 <mark> 锁住高亮选区
 */
export function createDraftSelectionPopoverController({
  rootEl,
  onAddQuote,
  onSubmitInlineEdit,
  isBusy = () => false,
  getActiveVersion = () => "polished"
} = {}) {
  let currentSelection = null;
  let anchorMarks = [];
  let mode = "hidden"; // hidden | actions | edit
  let selectionTimer = null;

  const query = (sel) => rootEl?.querySelector?.(sel) || null;
  const getScrollEl = () => query("[data-dp-paper-scroll]");
  const getCanvasEl = () => query("[data-dp-script-canvas]");
  const getPopoverEl = () => query("[data-dp-sel-popover]");
  const getActionsEl = () => query("[data-dp-sel-actions]");
  const getEditFormEl = () => query("[data-dp-sel-edit-form]");
  const getEditInputEl = () => query("[data-dp-sel-edit-input]");
  const getEditSubmitEl = () => query("[data-dp-sel-edit-submit]");

  function unwrapAnchorMarks() {
    for (const mark of anchorMarks) {
      if (!mark?.parentNode) continue;
      const parent = mark.parentNode;
      while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
      parent.removeChild(mark);
      parent.normalize?.();
    }
    anchorMarks = [];
  }

  function hide() {
    clearTimeout(selectionTimer);
    unwrapAnchorMarks();
    const popover = getPopoverEl();
    const actions = getActionsEl();
    const editForm = getEditFormEl();
    const editInput = getEditInputEl();
    const submitBtn = getEditSubmitEl();
    if (popover) popover.classList.add("hidden");
    if (actions) actions.classList.remove("hidden");
    if (editForm) editForm.classList.add("hidden");
    if (editInput) editInput.value = "";
    if (submitBtn) submitBtn.disabled = true;
    currentSelection = null;
    mode = "hidden";
  }

  function positionPopover(rect) {
    const scrollEl = getScrollEl();
    const popover = getPopoverEl();
    if (!scrollEl || !popover || !rect) return;
    const scrollRect = scrollEl.getBoundingClientRect();
    const topRel = rect.top - scrollRect.top + scrollEl.scrollTop;
    const bottomRel = rect.bottom - scrollRect.top + scrollEl.scrollTop;
    const centerX = rect.left - scrollRect.left + rect.width / 2;
    const halfGuard = mode === "edit" ? 210 : 120;
    const maxW = Math.max(halfGuard * 2, scrollEl.clientWidth || 640);
    const clampedX = Math.max(halfGuard, Math.min(maxW - halfGuard, centerX));
    const placeBelow = (rect.top - scrollRect.top) < 62;
    popover.classList.toggle("is-below", placeBelow);
    popover.style.left = `${clampedX}px`;
    popover.style.top = `${placeBelow ? bottomRel : topRel}px`;
    popover.classList.remove("hidden");
  }

  function detectSelectionMeta(range) {
    const startNode = range.startContainer;
    const startEl = startNode?.nodeType === 1 ? startNode : startNode?.parentElement;
    const scene = startEl?.closest?.("[data-scene]")?.dataset?.scene || "";
    const diffOrigin = startEl?.closest?.("[data-diff-origin]")?.dataset?.diffOrigin || "";
    const version = diffOrigin === "initial" ? "initial" : diffOrigin === "polished" ? "polished" : getActiveVersion();
    return { scene, version };
  }

  function highlightRangeWithMarks(range, canvasEl) {
    unwrapAnchorMarks();
    if (!range || !canvasEl || typeof document === "undefined" || !document.createTreeWalker) return null;
    const textNodes = [];
    const walker = document.createTreeWalker(canvasEl, 4 /* NodeFilter.SHOW_TEXT */);
    let node;
    while ((node = walker.nextNode())) {
      if (!node.nodeValue || !node.nodeValue.trim()) continue;
      if (range.intersectsNode && !range.intersectsNode(node)) continue;
      textNodes.push(node);
    }
    for (const textNode of textNodes) {
      const start = textNode === range.startContainer ? range.startOffset : 0;
      const end = textNode === range.endContainer ? range.endOffset : textNode.nodeValue.length;
      if (end <= start) continue;
      const subRange = document.createRange();
      subRange.setStart(textNode, start);
      subRange.setEnd(textNode, end);
      const mark = document.createElement("mark");
      mark.className = "dp-inline-anchor";
      try {
        subRange.surroundContents(mark);
        anchorMarks.push(mark);
      } catch {
        // 忽略极端节点边界
      }
    }
    return anchorMarks[0]?.getBoundingClientRect?.() || null;
  }

  function inspectNativeSelection() {
    if (isBusy() || mode === "edit") return;
    if (typeof window === "undefined" || !window.getSelection) return;
    const canvasEl = getCanvasEl();
    if (!canvasEl || canvasEl.classList.contains("hidden")) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) {
      if (mode === "actions") hide();
      return;
    }
    const text = sel.toString().replace(/\s+/gu, " ").trim();
    if (text.length < 2) {
      if (mode === "actions") hide();
      return;
    }
    const range = sel.getRangeAt(0);
    if (!canvasEl.contains(range.commonAncestorContainer)) return;
    const rect = range.getBoundingClientRect();
    if (!rect || (!rect.width && !rect.height)) return;
    const meta = detectSelectionMeta(range);
    currentSelection = {
      text,
      scene: meta.scene,
      version: meta.version,
      range: range.cloneRange(),
      rect
    };
    mode = "actions";
    const actions = getActionsEl();
    const editForm = getEditFormEl();
    if (actions) actions.classList.remove("hidden");
    if (editForm) editForm.classList.add("hidden");
    positionPopover(rect);
  }

  function enterInlineEdit() {
    if (!currentSelection || isBusy()) return;
    const canvasEl = getCanvasEl();
    const actions = getActionsEl();
    const editForm = getEditFormEl();
    const editInput = getEditInputEl();
    const submitBtn = getEditSubmitEl();
    if (!editForm || !editInput) return;

    const markedRect = highlightRangeWithMarks(currentSelection.range, canvasEl);
    window.getSelection?.()?.removeAllRanges?.();
    mode = "edit";
    if (actions) actions.classList.add("hidden");
    editForm.classList.remove("hidden");
    positionPopover(markedRect || currentSelection.rect);
    editInput.value = "";
    if (submitBtn) submitBtn.disabled = true;
    editInput.focus();
  }

  const onMouseUp = (event) => {
    const canvasEl = getCanvasEl();
    if (!canvasEl || !canvasEl.contains(event.target)) return;
    clearTimeout(selectionTimer);
    selectionTimer = setTimeout(inspectNativeSelection, 16);
  };

  const onKeyUp = (event) => {
    if (!["Shift", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    const canvasEl = getCanvasEl();
    if (!canvasEl || !canvasEl.contains(event.target)) return;
    clearTimeout(selectionTimer);
    selectionTimer = setTimeout(inspectNativeSelection, 24);
  };

  const onMouseDown = (event) => {
    if (mode === "hidden") return;
    const popover = getPopoverEl();
    if (popover && popover.contains(event.target)) return;
    const canvasEl = getCanvasEl();
    if (mode === "actions" && canvasEl && canvasEl.contains(event.target)) return;
    hide();
  };

  const onKeyDown = (event) => {
    if (event.key === "Escape" && mode !== "hidden") {
      event.stopPropagation();
      hide();
    }
  };

  const onClick = (event) => {
    const addBtn = event.target.closest?.("[data-dp-sel-add-quote]");
    if (addBtn) {
      event.preventDefault();
      if (!currentSelection) return;
      const payload = { text: currentSelection.text, scene: currentSelection.scene, version: currentSelection.version };
      hide();
      window.getSelection?.()?.removeAllRanges?.();
      onAddQuote?.(payload);
      return;
    }
    const editBtn = event.target.closest?.("[data-dp-sel-inline-edit]");
    if (editBtn) {
      event.preventDefault();
      enterInlineEdit();
      return;
    }
    const cancelBtn = event.target.closest?.("[data-dp-sel-cancel]");
    if (cancelBtn) {
      event.preventDefault();
      hide();
    }
  };

  const onInput = (event) => {
    if (!event.target.matches?.("[data-dp-sel-edit-input]")) return;
    const submitBtn = getEditSubmitEl();
    if (submitBtn) submitBtn.disabled = !String(event.target.value || "").trim() || isBusy();
  };

  const onSubmit = (event) => {
    const form = event.target.closest?.("[data-dp-sel-edit-form]");
    if (!form) return;
    event.preventDefault();
    if (!currentSelection || isBusy()) return;
    const editInput = getEditInputEl();
    const instruction = String(editInput?.value || "").trim();
    if (!instruction) return editInput?.focus?.();
    const payload = {
      text: currentSelection.text,
      scene: currentSelection.scene,
      version: currentSelection.version,
      instruction
    };
    for (const mark of anchorMarks) mark.classList.add("is-revising");
    const popover = getPopoverEl();
    if (popover) popover.classList.add("hidden");
    mode = "hidden";
    currentSelection = null;
    onSubmitInlineEdit?.(payload);
  };

  if (rootEl?.addEventListener) {
    rootEl.addEventListener("mouseup", onMouseUp);
    rootEl.addEventListener("keyup", onKeyUp);
    rootEl.addEventListener("click", onClick);
    rootEl.addEventListener("input", onInput);
    rootEl.addEventListener("submit", onSubmit);
  }
  if (typeof document !== "undefined" && document?.addEventListener) {
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown);
  }

  return {
    hide,
    destroy() {
      hide();
      if (rootEl?.removeEventListener) {
        rootEl.removeEventListener("mouseup", onMouseUp);
        rootEl.removeEventListener("keyup", onKeyUp);
        rootEl.removeEventListener("click", onClick);
        rootEl.removeEventListener("input", onInput);
        rootEl.removeEventListener("submit", onSubmit);
      }
      if (typeof document !== "undefined" && document?.removeEventListener) {
        document.removeEventListener("mousedown", onMouseDown);
        document.removeEventListener("keydown", onKeyDown);
      }
    }
  };
}

function formatInlineMarkup(text = "") {
  return escapeHtml(text).replace(/\*\*([^*]+)\*\*/gu, "<strong>$1</strong>");
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
