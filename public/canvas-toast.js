export const TOAST_DURATIONS = Object.freeze({
  success: 3800,
  error: 5500,
  warn: 5000,
  loading: 0
});

/**
 * Map application status tones to canonical toast tones.
 */
export function normalizeToastTone(tone) {
  const raw = String(tone || "").trim().toLowerCase();
  if (raw === "ready" || raw === "success") return "success";
  if (raw === "error") return "error";
  if (raw === "warn" || raw === "warning") return "warn";
  if (raw === "active" || raw === "loading") return "loading";
  return "";
}

/**
 * Decide whether a shot-video status update should show, update, ignore, or dismiss a top toast.
 */
export function classifyShotVideoToast(message, tone, { shotId } = {}) {
  const text = String(message || "").trim();
  const id = String(shotId || "").trim();
  const key = "shot-video:" + (id || "current");
  if (!text) return { action: "dismiss", key };
  const normalized = normalizeToastTone(tone);
  if (!normalized) return { action: "dismiss", key };
  if (normalized === "loading" && text === "正在校验视频参考素材…") return { action: "ignore" };
  const formatted = id && !text.includes(id) ? `${id} · ${text}` : text;
  return { action: "show", key, tone: normalized, message: formatted };
}

/**
 * Build toast payload for canvas slot auto-fill and slot-wide image replacement.
 */
export function formatSlotSyncToast(filled, { sourceNode = null, skipped = [], replaced = false } = {}) {
  const updatedList = Array.isArray(filled) ? filled : [];
  const skippedList = Array.isArray(skipped) ? skipped : [];
  if (!updatedList.length && !skippedList.length) return null;
  const shots = [...new Set(updatedList.map(item => item.shotId))];
  const skippedShots = [...new Set(skippedList.map(item => item.shotId))];
  const names = [...new Set([...updatedList, ...skippedList].map(item => item.slotName).filter(Boolean))];
  const subject = sourceNode?.slot?.name || (names.length === 1 ? names[0] : "");
  let message;
  if (!shots.length && skippedShots.length) {
    message = subject
      ? `「${subject}」仅替换当前节点，${skippedShots.join("、")} 正在生成已跳过`
      : `仅替换当前节点，${skippedShots.join("、")} 正在生成已跳过`;
  } else {
    const verb = replaced ? "同步替换" : "自动填充";
    message = subject
      ? `「${subject}」已${verb}到 ${shots.join("、")}`
      : `已将 ${names.slice(0, 3).join("、")}${names.length > 3 ? "等" : ""} ${verb}到 ${shots.join("、")}（共 ${updatedList.length} 个节点）`;
    if (skippedShots.length) message += `，${skippedShots.join("、")} 正在生成已跳过`;
  }
  return {
    key: "canvas-slot-autofill",
    tone: skippedShots.length ? "warn" : "ready",
    message
  };
}

/**
 * Return SVG icon markup for a toast tone.
 */
export function toastIconMarkup(tone) {
  if (tone === "success") {
    return '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><circle cx="10" cy="10" r="9" fill="#52c41a"/><path d="m6.3 10.2 2.4 2.4 5-5" fill="none" stroke="#141615" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  }
  if (tone === "error") {
    return '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><circle cx="10" cy="10" r="9" fill="#ff4d4f"/><path d="m7 7 6 6m0-6-6 6" fill="none" stroke="#141615" stroke-width="2" stroke-linecap="round"/></svg>';
  }
  if (tone === "warn") {
    return '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><circle cx="10" cy="10" r="9" fill="#faad14"/><path d="M10 5.8v5.2m0 3.1h.01" fill="none" stroke="#141615" stroke-width="2.1" stroke-linecap="round"/></svg>';
  }
  return '<svg class="sc-toast-spinner" viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><circle cx="10" cy="10" r="7.5" fill="none" stroke="#3d4045" stroke-width="2.4"/><path d="M10 2.5a7.5 7.5 0 0 1 7.5 7.5" fill="none" stroke="#ffad84" stroke-width="2.4" stroke-linecap="round"/></svg>';
}

/**
 * Manage a stacked top-center toast list with keyed updates, deduplication, and auto-dismiss.
 */
export function createCanvasToastController({ container, maxVisible = 4, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  if (!container) {
    return { show: () => null, dismiss() {}, clear() {}, list: () => [] };
  }
  const entries = [];
  let sequence = 0;

  function clearEntryTimer(entry) {
    if (entry.timer) {
      clearTimer(entry.timer);
      entry.timer = null;
    }
  }

  function removeEntry(entry) {
    clearEntryTimer(entry);
    const index = entries.indexOf(entry);
    if (index >= 0) entries.splice(index, 1);
    entry.el.remove();
  }

  function schedule(entry) {
    clearEntryTimer(entry);
    if (entry.duration > 0 && !entry.paused) {
      entry.timer = setTimer(() => removeEntry(entry), entry.duration);
    }
  }

  function updateEntryElement(entry, tone, text) {
    entry.tone = tone;
    entry.message = text;
    if (entry.el.dataset) entry.el.dataset.tone = tone;
    entry.el.setAttribute("data-tone", tone);
    entry.el.setAttribute("role", tone === "error" ? "alert" : "status");
    entry.iconEl.innerHTML = toastIconMarkup(tone);
    entry.textEl.textContent = text;
  }

  function evictIfFull() {
    while (entries.length >= maxVisible) {
      const victim = entries.find(item => item.duration > 0) || entries[0];
      if (!victim) break;
      removeEntry(victim);
    }
  }

  function show({ key = null, message, tone = "loading", duration } = {}) {
    const text = String(message || "").trim();
    if (!text) {
      if (key) dismiss(key);
      return null;
    }
    const normalized = normalizeToastTone(tone) || "loading";
    const ttl = duration !== undefined ? duration : TOAST_DURATIONS[normalized];

    if (key) {
      const existing = entries.find(item => item.key === key);
      if (existing) {
        if (existing.tone === normalized && existing.message === text) return existing.id;
        existing.duration = ttl;
        updateEntryElement(existing, normalized, text);
        schedule(existing);
        return existing.id;
      }
    } else {
      const duplicate = entries.find(item => !item.key && item.tone === normalized && item.message === text);
      if (duplicate) {
        duplicate.duration = ttl;
        schedule(duplicate);
        return duplicate.id;
      }
    }

    evictIfFull();

    const el = document.createElement("div");
    el.className = "sc-toast";
    const iconEl = document.createElement("span");
    iconEl.className = "sc-toast-icon";
    iconEl.setAttribute("aria-hidden", "true");
    const textEl = document.createElement("span");
    textEl.className = "sc-toast-text";
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "sc-toast-close";
    closeBtn.setAttribute("aria-label", "关闭通知");
    closeBtn.textContent = "×";
    el.append(iconEl, textEl, closeBtn);

    const entry = {
      id: "toast-" + (++sequence),
      key,
      tone: normalized,
      message: text,
      duration: ttl,
      paused: false,
      timer: null,
      el,
      iconEl,
      textEl
    };
    updateEntryElement(entry, normalized, text);
    closeBtn.addEventListener("click", () => removeEntry(entry));
    el.addEventListener("mouseenter", () => {
      entry.paused = true;
      clearEntryTimer(entry);
    });
    el.addEventListener("mouseleave", () => {
      entry.paused = false;
      schedule(entry);
    });

    entries.push(entry);
    container.append(el);
    schedule(entry);
    return entry.id;
  }

  function dismiss(keyOrId, { keepError = false } = {}) {
    if (!keyOrId) return;
    for (const entry of [...entries]) {
      if ((entry.key === keyOrId || entry.id === keyOrId) && !(keepError && entry.tone === "error")) removeEntry(entry);
    }
  }

  function clear() {
    for (const entry of [...entries]) removeEntry(entry);
  }

  function list() {
    return entries.map(({ id, key, tone, message }) => ({ id, key, tone, message }));
  }

  return { show, dismiss, clear, list };
}
