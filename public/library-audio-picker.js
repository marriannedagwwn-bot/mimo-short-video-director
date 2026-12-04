// 下游通用「从系列资料库选音色」弹窗（2026-12-03 UI 重设计）：供分镜页角色卡与分镜画布共用。
// 严格纯内存状态，不写任何浏览器存储。

const PROD_AUDIO_DATA_URL_RE = /^data:audio\/(?:mpeg|mp4|wav|x-wav);base64,[A-Za-z0-9+/]+=*$/iu;
const PLAY_ICON_SVG = `<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4.5 3.2a.7.7 0 0 1 1.05-.6l7.5 4.8a.7.7 0 0 1 0 1.2l-7.5 4.8a.7.7 0 0 1-1.05-.6V3.2z"/></svg>`;
const PAUSE_ICON_SVG = `<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="3.5" y="3" width="3" height="10" rx="1"/><rect x="9.5" y="3" width="3" height="10" rx="1"/></svg>`;

function normalizeMimeType(mime) {
  const clean = String(mime || "").split(";")[0].trim().toLowerCase();
  if (clean === "audio/mp3") return "audio/mpeg";
  if (clean === "audio/m4a" || clean === "audio/x-m4a") return "audio/mp4";
  return clean;
}

export function normalizeAudioDataUrl(dataUrl, fallbackMime = "") {
  const raw = String(dataUrl || "").trim();
  const match = /^data:([^;,]+)(?:;[^,]*)?,([A-Za-z0-9+/=]+)$/iu.exec(raw);
  if (!match) {
    throw new Error("参考音色格式无效（仅支持 MP3/M4A/WAV）");
  }
  const declared = normalizeMimeType(match[1]);
  const fallback = normalizeMimeType(fallbackMime);
  const mime = /^audio\/(?:mpeg|mp4|wav|x-wav)$/iu.test(declared)
    ? declared
    : /^audio\/(?:mpeg|mp4|wav|x-wav)$/iu.test(fallback)
      ? fallback
      : "";
  if (!mime) {
    throw new Error("参考音色格式不受支持（仅支持 MP3/M4A/WAV）");
  }
  const normalized = `data:${mime};base64,${match[2]}`;
  if (!PROD_AUDIO_DATA_URL_RE.test(normalized)) {
    throw new Error("参考音色编码无效（仅支持 MP3/M4A/WAV）");
  }
  return normalized;
}

export function rankLibraryAudioItems(items = [], { matchNames = [] } = {}) {
  const needles = [...new Set(
    (Array.isArray(matchNames) ? matchNames : [matchNames])
      .map((name) => ({ raw: String(name || "").trim(), key: normalizeKey(name) }))
      .filter((entry) => entry.key)
  )];
  const scored = [];
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    if (!item || item.deleted || !item.audioUrl) continue;
    const subject = normalizeKey(item.subject);
    const aliases = (item.aliases || []).map(normalizeKey).filter(Boolean);
    const terms = (item.terms || []).map(normalizeKey).filter(Boolean);
    const facet = normalizeKey(item.facet);

    let matchScore = 0;
    let matchedName = "";
    for (const needle of needles) {
      let score = 0;
      if (subject === needle.key || aliases.includes(needle.key)) {
        score = 100;
      } else if (
        subject.includes(needle.key) ||
        needle.key.includes(subject) ||
        aliases.some((a) => a.includes(needle.key) || needle.key.includes(a))
      ) {
        score = 60;
      } else if (terms.some((t) => t === needle.key || t.includes(needle.key) || needle.key.includes(t))) {
        score = 30;
      }
      if (score > matchScore) {
        matchScore = score;
        matchedName = needle.raw;
      }
    }
    const facetScore = /音色/u.test(facet) ? 5 : 0;
    const alwaysScore = item.alwaysInclude ? 2 : 0;
    scored.push({
      item: { ...item, matched: matchScore > 0, matchedName },
      matchScore,
      facetScore,
      alwaysScore,
      index
    });
  }
  scored.sort(
    (a, b) =>
      b.matchScore - a.matchScore ||
      b.facetScore - a.facetScore ||
      b.alwaysScore - a.alwaysScore ||
      a.index - b.index
  );
  return scored.map((entry) => entry.item);
}

export function openLibraryAudioPicker({
  preferredSeries = "默认系列",
  matchNames = [],
  targetCharacters = [],
  defaultTargetCharacter = "",
  allowSyncAllSpeakingShots = false,
  primaryActionLabel = "用于本镜",
  title = "",
  subtitle = "",
  fetcher = (...args) => fetch(...args),
  loadAudioDataUrl = null,
  mountRoot = null
} = {}) {
  const doc = mountRoot?.ownerDocument || document;
  const host = mountRoot || doc.body;
  if (!host) return Promise.resolve(null);

  const normalizedTargets = (Array.isArray(targetCharacters) ? targetCharacters : [])
    .map((entry) => {
      if (typeof entry === "string") return { name: entry.trim(), speaking: false };
      if (entry && typeof entry === "object") {
        return { name: String(entry.name || entry.characterName || "").trim(), speaking: Boolean(entry.speaking) };
      }
      return null;
    })
    .filter((entry) => entry && entry.name);
  const uniqueTargets = [];
  const seenTargets = new Set();
  for (const entry of normalizedTargets) {
    if (seenTargets.has(entry.name)) continue;
    seenTargets.add(entry.name);
    uniqueTargets.push(entry);
  }
  const initialTarget = uniqueTargets.some((t) => t.name === defaultTargetCharacter)
    ? defaultTargetCharacter
    : (uniqueTargets[0]?.name || "");

  return new Promise((resolve) => {
    let settled = false;
    let series = String(preferredSeries || "默认系列");
    let seriesList = [series];
    let searchQuery = "";
    let filterMode = "all";
    let selectedTarget = initialTarget;
    let userPickedTarget = false;
    let rawItems = [];
    let items = [];
    let selectedId = "";
    let syncAll = Boolean(allowSyncAllSpeakingShots && initialTarget);
    let playingId = "";
    let loading = true;
    let pickingId = "";
    let statusText = "";
    let statusTone = "";

    const modalTitle = title || (initialTarget ? `为「${initialTarget}」从系列资料库选音色` : "从系列资料库选参考音色");
    const modalSubtitle = subtitle || "仅引用音色 · 不作废画布已有视频";

    const backdrop = doc.createElement("div");
    backdrop.className = "modal-backdrop lib-picker-backdrop";
    backdrop.setAttribute("role", "dialog");
    backdrop.setAttribute("aria-modal", "true");
    backdrop.setAttribute("aria-label", modalTitle);

    function stopPlayingAudio() {
      if (!playingId) return;
      const el = backdrop.querySelector?.(`[data-lib-audio-el="${playingId}"]`);
      if (el && typeof el.pause === "function") el.pause();
      playingId = "";
    }

    function close(result = null) {
      if (settled) return;
      settled = true;
      stopPlayingAudio();
      doc.removeEventListener?.("keydown", onKeyDown);
      backdrop.remove?.();
      resolve(result);
    }

    function onKeyDown(event) {
      if (event.key === "Escape") {
        close(null);
        return;
      }
      if (event.key === "Enter" && !pickingId) {
        const tag = String(event.target?.tagName || "").toUpperCase();
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "BUTTON") return;
        const chosen = items.find((item) => item.id === selectedId);
        if (!chosen) return;
        const targetName = resolvedTargetFor(chosen);
        const canSync = Boolean(allowSyncAllSpeakingShots && targetName);
        void pickItem(chosen, canSync && syncAll ? "all" : "single");
      }
    }

    async function fetchJson(url) {
      const response = await fetcher(url);
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) {
        throw new Error(data.error || `请求失败（${response.status}）`);
      }
      return data;
    }

    async function defaultLoadAudio(url, fallbackMime = "") {
      const response = await fetcher(url);
      if (!response.ok) throw new Error(`读取音色失败（${response.status}）`);
      const blob = await response.blob();
      const rawDataUrl = await new Promise((res, rej) => {
        const reader = new FileReader();
        reader.onload = () => res(String(reader.result || ""));
        reader.onerror = () => rej(new Error("读取音色内容失败"));
        reader.readAsDataURL(blob);
      });
      return normalizeAudioDataUrl(rawDataUrl, fallbackMime || blob.type || "");
    }

    function rerankItems() {
      const activeNames = userPickedTarget
        ? (selectedTarget ? [selectedTarget] : [])
        : matchNames;
      items = rankLibraryAudioItems(rawItems, { matchNames: activeNames });
      if (!items.some((x) => x.id === selectedId)) {
        selectedId = items[0]?.id || "";
      }
    }

    async function loadItems(targetSeries = series) {
      stopPlayingAudio();
      loading = true;
      statusText = "";
      statusTone = "";
      render();
      try {
        const res = await fetchJson(
          `/api/director-agent/plan/library/items?series=${encodeURIComponent(targetSeries)}&withAudio=1`
        );
        if (settled || targetSeries !== series) return;
        rawItems = Array.isArray(res.items) ? res.items : [];
        selectedId = "";
        rerankItems();
      } catch (error) {
        if (settled) return;
        rawItems = [];
        items = [];
        selectedId = "";
        statusText = `加载资料库失败 · ${error.message}`;
        statusTone = "error";
      } finally {
        if (!settled) {
          loading = false;
          render();
        }
      }
    }

    async function init() {
      render();
      try {
        const res = await fetchJson("/api/director-agent/plan/series");
        if (settled) return;
        if (Array.isArray(res.series) && res.series.length) {
          seriesList = res.series;
          if (!seriesList.includes(series)) series = seriesList[0];
        }
      } catch {
        // Fallback to preferredSeries when series listing fails.
      }
      await loadItems(series);
    }

    function filteredItems() {
      const q = searchQuery.trim().toLowerCase();
      return items.filter((item) => {
        if (filterMode === "matched" && !item.matched) return false;
        if (!q) return true;
        const haystack = [
          item.subject,
          item.facet,
          item.detail,
          item.audioName,
          ...(item.aliases || []),
          ...(item.terms || [])
        ]
          .filter(Boolean)
          .join("\n")
          .toLowerCase();
        return haystack.includes(q);
      });
    }

    function resolvedTargetFor(item) {
      if (!userPickedTarget && item?.matchedName && uniqueTargets.some((t) => t.name === item.matchedName)) {
        return item.matchedName;
      }
      return selectedTarget;
    }

    async function pickItem(item, scope = "single") {
      if (settled || pickingId || !item?.audioUrl) return;
      stopPlayingAudio();
      pickingId = item.id;
      statusText = `正在读取「${item.subject} · ${item.facet}」音色…`;
      statusTone = "";
      render();
      try {
        const loader = loadAudioDataUrl || defaultLoadAudio;
        const rawDataUrl = await loader(item.audioUrl, item.audioMime || "");
        const dataUrl = normalizeAudioDataUrl(rawDataUrl, item.audioMime || "");
        const mimeMatch = /^data:([^;,]+);base64,/iu.exec(dataUrl);
        const audioMime = item.audioMime || mimeMatch?.[1] || "audio/mpeg";
        close({
          series: item.series || series,
          id: item.id,
          subject: item.subject,
          facet: item.facet,
          detail: item.detail || "",
          audioName: item.audioName || `${item.subject}-${item.facet}.mp3`,
          audioMime,
          audioDurationSeconds: Number(item.audioDurationSeconds) || 0,
          audioSizeBytes: Number(item.audioSizeBytes) || 0,
          audioUrl: item.audioUrl,
          dataUrl,
          targetCharacter: resolvedTargetFor(item),
          scope: scope === "all" ? "all" : "single"
        });
      } catch (error) {
        if (settled) return;
        pickingId = "";
        statusText = `读取音色失败 · ${error.message}`;
        statusTone = "error";
        render();
      }
    }

    function renderCard(item) {
      const isSelected = selectedId === item.id;
      const isPlaying = playingId === item.id;
      const dur = Number(item.audioDurationSeconds) || 0;
      const durText = dur > 0 ? formatTime(dur) : "0:00";
      const formatLabel = detectAudioFormat(item.audioName, item.audioMime);
      const bars = buildWaveformBars(item.id || item.audioName || item.subject, 48)
        .map((h) => `<span class="lib-audio-bar" style="height:${h}%"></span>`)
        .join("");
      const cleanNote = isRedundantDetail(item.detail, item.subject, item.audioName)
        ? ""
        : truncate(item.detail, 80);

      return `<article class="lib-audio-card${item.matched ? " is-matched" : ""}${isSelected ? " is-selected" : ""}${isPlaying ? " is-playing" : ""}" data-lib-audio-card="${escapeHtml(item.id)}" aria-selected="${isSelected ? "true" : "false"}">
        <button type="button" class="lib-audio-play-btn${isPlaying ? " is-playing" : ""}" data-lib-audio-play="${escapeHtml(item.id)}" aria-label="${isPlaying ? "暂停" : "试听"} ${escapeHtml(item.subject)} ${escapeHtml(item.facet)}">
          ${isPlaying ? PAUSE_ICON_SVG : PLAY_ICON_SVG}
        </button>
        <div class="lib-audio-card-body">
          <div class="lib-audio-card-top">
            <strong class="lib-audio-card-title">${escapeHtml(item.subject)} · ${escapeHtml(item.facet)}</strong>
            ${item.matched ? `<span class="lib-picker-match">推荐匹配</span>` : ""}
            ${formatLabel ? `<span class="lib-audio-format">${escapeHtml(formatLabel)}</span>` : ""}
            ${item.audioName ? `<span class="lib-audio-filename" title="${escapeHtml(item.audioName)}">${escapeHtml(item.audioName)}</span>` : ""}
          </div>
          <div class="lib-audio-wave-row">
            <div class="lib-audio-wave" data-lib-audio-wave="${escapeHtml(item.id)}" title="点击波形试听或定位">${bars}</div>
            <span class="lib-audio-time" data-lib-audio-time="${escapeHtml(item.id)}">0:00 / ${escapeHtml(durText)}</span>
          </div>
          ${cleanNote ? `<p class="lib-audio-card-detail" title="${escapeHtml(cleanNote)}">${escapeHtml(cleanNote)}</p>` : ""}
        </div>
        <div class="lib-audio-card-check" aria-hidden="true">
          <span class="lib-audio-radio">
            <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.2 6.2l2.6 2.6 5-5.4"/></svg>
          </span>
        </div>
        <audio class="lib-audio-player-native" preload="metadata" src="${escapeHtml(item.audioUrl)}" data-lib-audio-el="${escapeHtml(item.id)}" aria-label="试听 ${escapeHtml(item.subject)} ${escapeHtml(item.facet)}"></audio>
      </article>`;
    }

    function renderList(visible) {
      if (loading) return `<p class="lib-picker-empty">正在读取系列参考音色…</p>`;
      if (!visible.length) {
        if (items.length) {
          return `<div class="lib-audio-empty-wrap">
            <p class="lib-picker-empty">没有匹配当前筛选或搜索词的音色。</p>
            <button type="button" class="outline-button lib-audio-reset-btn" data-lib-audio-reset>清空筛选与搜索</button>
          </div>`;
        }
        return `<p class="lib-picker-empty">当前系列人物资料库暂无可用参考音色；可先在右下角「导演助手 → 资料库 → + 添加参考音色」上传（2–15 秒 MP3/M4A/WAV）。</p>`;
      }
      const matchedItems = visible.filter((item) => item.matched);
      const otherItems = visible.filter((item) => !item.matched);
      const blocks = [];
      if (matchedItems.length) {
        const headingTarget = selectedTarget ? `为「${escapeHtml(selectedTarget)}」推荐匹配` : "推荐匹配";
        blocks.push(`<section class="lib-audio-group">
          <div class="lib-audio-group-head"><span>${headingTarget}</span><small>${matchedItems.length} 条</small></div>
          <div class="lib-audio-list">${matchedItems.map(renderCard).join("")}</div>
        </section>`);
      }
      if (otherItems.length) {
        const otherHeading = matchedItems.length ? "系列资料库其他音色" : "全部可用音色";
        blocks.push(`<section class="lib-audio-group">
          <div class="lib-audio-group-head"><span>${otherHeading}</span><small>${otherItems.length} 条</small></div>
          <div class="lib-audio-list">${otherItems.map(renderCard).join("")}</div>
        </section>`);
      }
      return blocks.join("");
    }

    function renderFooterHtml() {
      const chosen = items.find((item) => item.id === selectedId) || null;
      const busy = Boolean(pickingId);
      if (!chosen) {
        return `<footer class="lib-audio-foot">
          <div class="lib-audio-foot-left"><span class="lib-audio-foot-hint">请从上方列表选择一条参考音色</span></div>
          <div class="lib-audio-foot-actions">
            <button type="button" class="outline-button" data-lib-audio-close>取消</button>
            <button type="button" class="lib-audio-confirm-btn" disabled>请选择音色</button>
          </div>
        </footer>`;
      }
      const targetName = resolvedTargetFor(chosen);
      const targetDisplay = targetName || "通用参考音色";
      const canSync = Boolean(allowSyncAllSpeakingShots && targetName);
      const scope = canSync && syncAll ? "all" : "single";
      const confirmLabel = pickingId === chosen.id
        ? "读取中…"
        : (canSync && syncAll ? "用于本镜并同步" : primaryActionLabel);
      return `<footer class="lib-audio-foot">
        <div class="lib-audio-foot-left">
          <div class="lib-audio-foot-summary">
            <span>已选 <strong>${escapeHtml(chosen.subject)} · ${escapeHtml(chosen.facet)}</strong></span>
            ${uniqueTargets.length ? `<span class="lib-audio-bind-hint">→ 绑定到 ${escapeHtml(targetDisplay)}</span>` : ""}
          </div>
          ${canSync ? `<label class="lib-audio-sync-check">
            <input type="checkbox" data-lib-audio-sync-all${syncAll ? " checked" : ""}>
            <span>同步该角色所有说话镜头（${escapeHtml(targetName)}）</span>
          </label>` : ""}
        </div>
        <div class="lib-audio-foot-actions">
          <button type="button" class="outline-button" data-lib-audio-close${busy ? " disabled" : ""}>取消</button>
          <button type="button" class="lib-audio-confirm-btn" data-lib-audio-pick="${escapeHtml(chosen.id)}" data-lib-audio-scope="${scope}"${busy ? " disabled" : ""}>${escapeHtml(confirmLabel)}</button>
        </div>
      </footer>`;
    }

    function render() {
      const visible = filteredItems();
      const matchedCount = items.filter((item) => item.matched).length;
      const seriesOptions = [...new Set([series, ...seriesList])]
        .map((name) => `<option value="${escapeHtml(name)}"${name === series ? " selected" : ""}>${escapeHtml(name)}</option>`)
        .join("");
      const targetPillsHtml = uniqueTargets.length
        ? `<div class="lib-audio-target-bar">
            <span class="lib-audio-target-label">绑定到角色</span>
            <div class="lib-audio-target-pills">
              ${uniqueTargets.map((entry) => {
                const active = entry.name === selectedTarget;
                return `<button type="button" class="lib-audio-target-pill${active ? " is-active" : ""}" data-lib-audio-target-pill="${escapeHtml(entry.name)}">
                  ${entry.speaking ? `<span class="lib-audio-speaking-dot"></span>` : ""}
                  <span>${escapeHtml(entry.name)}</span>
                  ${entry.speaking ? `<span class="lib-audio-speaking-tag">本镜说话</span>` : ""}
                </button>`;
              }).join("")}
              <button type="button" class="lib-audio-target-pill${selectedTarget === "" ? " is-active" : ""}" data-lib-audio-target-pill="">通用参考音色</button>
            </div>
          </div>`
        : "";
      const statusHtml = statusText
        ? `<p class="lib-picker-status${statusTone ? ` is-${escapeHtml(statusTone)}` : ""}" role="status">${escapeHtml(statusText)}</p>`
        : "";

      backdrop.innerHTML = `<div class="modal lib-picker-modal lib-audio-picker-modal">
        <div class="lib-audio-head">
          <div class="lib-picker-head">
            <div>
              <div class="lib-audio-eyebrow-row">
                <span class="lib-audio-safe-pill">${escapeHtml(modalSubtitle)}</span>
              </div>
              <strong class="lib-audio-title">${escapeHtml(modalTitle)}</strong>
            </div>
            <button type="button" class="icon-button" data-lib-audio-close aria-label="关闭选音色弹窗">×</button>
          </div>
          ${targetPillsHtml}
        </div>
        <div class="lib-picker-toolbar lib-audio-toolbar">
          <label class="lib-picker-series">系列
            <select data-lib-audio-series aria-label="选择故事系列">${seriesOptions}</select>
          </label>
          ${matchedCount > 0 ? `<div class="lib-picker-tabs" role="tablist" aria-label="音色筛选">
            <button type="button" class="lib-picker-tab${filterMode === "all" ? " is-active" : ""}" data-lib-audio-filter="all">全部 (${items.length})</button>
            <button type="button" class="lib-picker-tab${filterMode === "matched" ? " is-active" : ""}" data-lib-audio-filter="matched">推荐匹配 (${matchedCount})</button>
          </div>` : ""}
          <input type="search" class="lib-picker-search" data-lib-audio-search value="${escapeHtml(searchQuery)}" placeholder="搜角色名、音色备注或文件名…">
        </div>
        ${statusHtml}
        <div class="lib-picker-scroll lib-audio-scroll">${renderList(visible)}</div>
        <div class="lib-audio-foot-slot">${renderFooterHtml()}</div>
      </div>`;
      bindAudioElements();
    }

    function updateAudioVisualProgress(id, audioEl, { reset = false } = {}) {
      const card = backdrop.querySelector?.(`[data-lib-audio-card="${id}"]`);
      if (!card) return;
      const item = items.find((entry) => entry.id === id);
      const fallbackDur = Number(item?.audioDurationSeconds) || 0;
      const dur = audioEl && Number.isFinite(audioEl.duration) && audioEl.duration > 0 ? audioEl.duration : fallbackDur;
      const cur = reset ? 0 : (Number(audioEl?.currentTime) || 0);
      const ratio = dur > 0 ? Math.min(1, Math.max(0, cur / dur)) : 0;
      const bars = card.querySelectorAll?.(".lib-audio-bar") || [];
      const filledCount = reset ? 0 : Math.round(ratio * bars.length);
      bars.forEach((bar, idx) => bar.classList?.toggle?.("is-filled", idx < filledCount));
      const timeEl = card.querySelector?.(`[data-lib-audio-time="${id}"]`);
      if (timeEl && dur > 0) {
        timeEl.textContent = `${formatTime(cur)} / ${formatTime(dur)}`;
      }
    }

    function bindAudioElements() {
      const audioEls = backdrop.querySelectorAll?.("[data-lib-audio-el]") || [];
      audioEls.forEach((audioEl) => {
        if (!audioEl || audioEl.dataset?.libAudioBound === "1") return;
        const id = audioEl.dataset?.libAudioEl;
        if (!id) return;
        audioEl.dataset.libAudioBound = "1";
        audioEl.addEventListener?.("loadedmetadata", () => {
          if (audioEl.dataset.pendingSeekRatio !== undefined) {
            const pendingRatio = Number(audioEl.dataset.pendingSeekRatio);
            delete audioEl.dataset.pendingSeekRatio;
            if (Number.isFinite(pendingRatio) && Number.isFinite(audioEl.duration) && audioEl.duration > 0) {
              audioEl.currentTime = audioEl.duration * Math.max(0, Math.min(1, pendingRatio));
            }
          }
          updateAudioVisualProgress(id, audioEl);
        });
        audioEl.addEventListener?.("timeupdate", () => updateAudioVisualProgress(id, audioEl));
        audioEl.addEventListener?.("ended", () => {
          if (playingId === id) {
            playingId = "";
            syncPlaybackUi();
          }
          updateAudioVisualProgress(id, audioEl, { reset: true });
        });
        audioEl.addEventListener?.("error", () => {
          if (playingId === id) {
            playingId = "";
            syncPlaybackUi();
          }
        });
      });
    }

    function syncPlaybackUi() {
      const cards = backdrop.querySelectorAll?.("[data-lib-audio-card]") || [];
      if (!cards.length) {
        render();
        return;
      }
      cards.forEach((card) => {
        const id = card.dataset?.libAudioCard || "";
        const isPlaying = Boolean(id && id === playingId);
        card.classList?.toggle?.("is-playing", isPlaying);
        const playBtn = card.querySelector?.("[data-lib-audio-play]");
        if (playBtn) {
          playBtn.classList?.toggle?.("is-playing", isPlaying);
          playBtn.innerHTML = isPlaying ? PAUSE_ICON_SVG : PLAY_ICON_SVG;
          const item = items.find((entry) => entry.id === id);
          if (item) {
            playBtn.setAttribute?.("aria-label", `${isPlaying ? "暂停" : "试听"} ${item.subject} ${item.facet}`);
          }
        }
      });
    }

    function syncSelectionUi() {
      const footSlot = backdrop.querySelector?.(".lib-audio-foot-slot");
      if (!footSlot) {
        render();
        return;
      }
      const cards = backdrop.querySelectorAll?.("[data-lib-audio-card]") || [];
      cards.forEach((card) => {
        const isSelected = Boolean(card.dataset?.libAudioCard && card.dataset.libAudioCard === selectedId);
        card.classList?.toggle?.("is-selected", isSelected);
        card.setAttribute?.("aria-selected", isSelected ? "true" : "false");
      });
      footSlot.innerHTML = renderFooterHtml();
    }

    function togglePlayItem(id, seekRatio = null) {
      const audioEl = backdrop.querySelector?.(`[data-lib-audio-el="${id}"]`);
      if (!audioEl) return;

      if (playingId && playingId !== id) {
        const prevId = playingId;
        const prevEl = backdrop.querySelector?.(`[data-lib-audio-el="${prevId}"]`);
        if (prevEl && typeof prevEl.pause === "function") {
          prevEl.pause();
          try { prevEl.currentTime = 0; } catch {}
        }
        updateAudioVisualProgress(prevId, prevEl, { reset: true });
      }

      if (playingId === id && seekRatio === null) {
        audioEl.pause?.();
        playingId = "";
        syncPlaybackUi();
        return;
      }

      bindAudioElements();

      if (seekRatio !== null) {
        const clamped = Math.max(0, Math.min(1, seekRatio));
        if (Number.isFinite(audioEl.duration) && audioEl.duration > 0) {
          audioEl.currentTime = audioEl.duration * clamped;
          updateAudioVisualProgress(id, audioEl);
        } else {
          audioEl.dataset.pendingSeekRatio = String(clamped);
        }
      }
      playingId = id;
      syncPlaybackUi();
      if (typeof audioEl.play === "function") {
        void Promise.resolve(audioEl.play()).catch(() => {
          if (playingId === id) {
            playingId = "";
            syncPlaybackUi();
          }
        });
      }
    }

    backdrop.addEventListener("click", (event) => {
      if (event.target === backdrop) {
        close(null);
        return;
      }
      const closeBtn = event.target?.closest?.("[data-lib-audio-close]");
      if (closeBtn) {
        close(null);
        return;
      }
      const pickBtn = event.target?.closest?.("[data-lib-audio-pick]");
      if (pickBtn) {
        const chosen = items.find((item) => item.id === pickBtn.dataset.libAudioPick);
        if (chosen) void pickItem(chosen, pickBtn.dataset.libAudioScope || "single");
        return;
      }
      const targetPill = event.target?.closest?.("[data-lib-audio-target-pill]");
      if (targetPill) {
        stopPlayingAudio();
        selectedTarget = targetPill.dataset.libAudioTargetPill ?? "";
        userPickedTarget = true;
        rerankItems();
        if (filterMode === "matched" && !items.some((item) => item.matched)) {
          filterMode = "all";
        }
        render();
        return;
      }
      const resetBtn = event.target?.closest?.("[data-lib-audio-reset]");
      if (resetBtn) {
        stopPlayingAudio();
        searchQuery = "";
        filterMode = "all";
        render();
        return;
      }
      const filterBtn = event.target?.closest?.("[data-lib-audio-filter]");
      if (filterBtn) {
        stopPlayingAudio();
        filterMode = filterBtn.dataset.libAudioFilter || "all";
        render();
        return;
      }
      const playBtn = event.target?.closest?.("[data-lib-audio-play]");
      if (playBtn) {
        togglePlayItem(playBtn.dataset.libAudioPlay);
        return;
      }
      const waveEl = event.target?.closest?.("[data-lib-audio-wave]");
      if (waveEl) {
        const id = waveEl.dataset.libAudioWave;
        if (selectedId !== id) {
          selectedId = id;
          syncSelectionUi();
        }
        const rect = waveEl.getBoundingClientRect?.();
        const ratio = rect && rect.width > 0 && typeof event.clientX === "number"
          ? (event.clientX - rect.left) / rect.width
          : 0;
        togglePlayItem(id, ratio);
        return;
      }
      const cardEl = event.target?.closest?.("[data-lib-audio-card]");
      if (cardEl) {
        selectedId = cardEl.dataset.libAudioCard;
        syncSelectionUi();
      }
    });

    backdrop.addEventListener("dblclick", (event) => {
      if (event.target?.closest?.("[data-lib-audio-play], [data-lib-audio-wave]")) return;
      const cardEl = event.target?.closest?.("[data-lib-audio-card]");
      if (!cardEl) return;
      const chosen = items.find((item) => item.id === cardEl.dataset.libAudioCard);
      if (!chosen) return;
      const targetName = resolvedTargetFor(chosen);
      const canSync = Boolean(allowSyncAllSpeakingShots && targetName);
      void pickItem(chosen, canSync && syncAll ? "all" : "single");
    });

    backdrop.addEventListener("change", (event) => {
      if (event.target?.dataset?.libAudioSeries !== undefined) {
        series = event.target.value || "默认系列";
        void loadItems(series);
        return;
      }
      if (event.target?.dataset?.libAudioTarget !== undefined) {
        stopPlayingAudio();
        selectedTarget = event.target.value || "";
        userPickedTarget = true;
        rerankItems();
        render();
        return;
      }
      if (event.target?.dataset?.libAudioSyncAll !== undefined) {
        syncAll = Boolean(event.target.checked);
        syncSelectionUi();
      }
    });

    backdrop.addEventListener("input", (event) => {
      if (event.target?.dataset?.libAudioSearch !== undefined) {
        stopPlayingAudio();
        searchQuery = event.target.value || "";
        const scrollEl = backdrop.querySelector?.(".lib-picker-scroll");
        if (scrollEl) {
          scrollEl.innerHTML = renderList(filteredItems());
          bindAudioElements();
        } else {
          render();
        }
      }
    });

    doc.addEventListener?.("keydown", onKeyDown);
    host.append(backdrop);
    void init();
  });
}

function formatTime(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, "0")}`;
}

function detectAudioFormat(fileName = "", mime = "") {
  const ext = /\.([a-z0-9]+)$/iu.exec(String(fileName || "").trim())?.[1]?.toUpperCase();
  if (ext) return ext;
  const cleanMime = String(mime || "").toLowerCase();
  if (cleanMime.includes("wav")) return "WAV";
  if (cleanMime.includes("mp4") || cleanMime.includes("m4a")) return "M4A";
  if (cleanMime.includes("mpeg") || cleanMime.includes("mp3")) return "MP3";
  return "";
}

function isRedundantDetail(detail = "", subject = "", fileName = "") {
  const d = String(detail || "").trim();
  if (!d) return true;
  const normalized = d.replace(/\s+/gu, "");
  const subj = String(subject || "").trim().replace(/\s+/gu, "");
  const fname = String(fileName || "").trim().replace(/\s+/gu, "");
  if (normalized === `${subj}的参考音色` || normalized === `${subj}的参考音色(${fname})` || normalized === `${subj}的参考音色（${fname}）`) {
    return true;
  }
  return false;
}

function buildWaveformBars(seedText = "", count = 48) {
  let seed = 2166136261;
  const str = String(seedText || "voice");
  for (let i = 0; i < str.length; i += 1) {
    seed ^= str.charCodeAt(i);
    seed = Math.imul(seed, 16777619);
  }
  const bars = [];
  const phase = ((seed >>> 0) % 100) / 100 * Math.PI * 2;
  for (let i = 0; i < count; i += 1) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    const t = i / Math.max(1, count - 1);
    const rand = ((seed >>> 0) % 1000) / 1000;
    const edgeEnvelope = Math.pow(Math.sin(t * Math.PI), 0.55);
    const phraseWave = 0.55 + 0.45 * Math.sin(t * Math.PI * 3.2 + phase);
    const amp = (0.18 + 0.82 * rand * phraseWave) * (0.32 + 0.68 * edgeEnvelope);
    bars.push(Math.max(16, Math.min(96, Math.round(amp * 100))));
  }
  return bars;
}

function normalizeKey(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .normalize("NFKC");
}

function truncate(text, max) {
  const s = String(text || "").trim().replace(/\s+/gu, " ");
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function escapeHtml(text) {
  return String(text ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
