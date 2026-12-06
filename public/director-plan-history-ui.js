// 故事规划助手（2026-12-06）左侧历史规划列表 UI：
// 零浏览器存储，全部读写服务端 SQLite（/api/director-agent/plan/sessions）。
// 支持自动保存、按当前分镜/正文自动找回原规划、按系列/全部筛选、搜索、复制另改、重命名与删除。
import { normalizeStoryText } from "./story-entry.js";

const SAVE_DEBOUNCE_MS = 550;
const SEARCH_DEBOUNCE_MS = 180;

export function createPlanHistoryUi({
  find,
  plan,
  getSeries = () => "默认系列",
  setSeries = () => false,
  getCurrentStoryContext = () => ({ runId: "", storyText: "", inStoryboard: false }),
  onBeforeSwitch = () => {},
  onAfterLoad = () => {},
  onResetToNew = () => {},
  render = () => {},
  confirm = (msg) => (typeof window !== "undefined" && typeof window.confirm === "function" ? window.confirm(msg) : false),
  prompt = (msg, def = "") => (typeof window !== "undefined" && typeof window.prompt === "function" ? window.prompt(msg, def) : ""),
  fetcher = (...args) => fetch(...args)
}) {
  let sidebarOpen = typeof window === "undefined" || !Number.isFinite(Number(window.innerWidth))
    ? true
    : window.innerWidth >= 1080;
  let scope = "series"; // "series" | "all"
  let searchQuery = "";
  let sessions = [];
  let totalAll = 0;
  let totalInSeries = 0;
  let matchedSessionId = "";
  let matchedSessionSeries = "";
  let currentSessionId = "";
  let currentSessionMeta = null;
  let sessionEpoch = 0;
  let autoRestoredForStory = false;
  let saveState = "idle"; // "idle" | "saving" | "saved" | "error"
  let saveError = "";
  let busy = false;
  let lastSavedSignature = "";
  let saveTimer = null;
  let searchTimer = null;
  let saveChain = Promise.resolve();
  let lastListSignature = "";
  let lastStoryLinkSignature = "";
  let listLoaded = false;

  async function request(path, options = {}) {
    const response = await fetcher(`/api/director-agent/plan/sessions${path}`, options);
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok) {
      throw new Error(data.error || `请求失败（${response.status}）`);
    }
    return data;
  }

  async function computeStoryDigest(text) {
    const normalized = normalizeStoryText(String(text || ""));
    if (!normalized) return "";
    try {
      const subtle = typeof crypto !== "undefined" ? crypto.subtle : null;
      if (!subtle || typeof TextEncoder === "undefined") return "";
      const digestBuf = await subtle.digest("SHA-256", new TextEncoder().encode(normalized));
      return Array.from(new Uint8Array(digestBuf), (b) => b.toString(16).padStart(2, "0")).join("");
    } catch {
      return "";
    }
  }

  function clearSaveTimer() {
    if (saveTimer !== null) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
  }

  function snapshotSignature(snapshot, series) {
    return JSON.stringify([
      series,
      snapshot.sequence,
      snapshot.messages?.length || 0,
      snapshot.messages?.at(-1)?.id || "",
      snapshot.messages?.at(-1)?.questionCardState || "",
      snapshot.planState,
      snapshot.draft?.title || "",
      snapshot.draft?.storyText || "",
      snapshot.draftVersion,
      snapshot.finalReviewEnabled,
      snapshot.activeQuestions ? [snapshot.activeQuestions.messageId, snapshot.activeQuestions.activeIndex, snapshot.activeQuestions.selections] : null,
      snapshot.usageTotal?.calls || 0,
      (snapshot.mediaAssets || []).map((m) => m.id)
    ]);
  }

  function upsertSessionInList(summary) {
    if (!summary?.id) return;
    const isMatched = Boolean(matchedSessionId && summary.id === matchedSessionId);
    const enriched = { ...summary, isCurrentStory: isMatched || Boolean(summary.isCurrentStory) };
    const idx = sessions.findIndex((item) => item.id === summary.id);
    if (idx >= 0) {
      sessions = [enriched, ...sessions.slice(0, idx), ...sessions.slice(idx + 1)];
    } else {
      const inCurrentScope = scope === "all" || summary.series === getSeries();
      const matchesSearch = !searchQuery.trim()
        || `${summary.title} ${summary.snippet} ${summary.series}`.toLowerCase().includes(searchQuery.trim().toLowerCase());
      if (inCurrentScope && matchesSearch) {
        sessions = [enriched, ...sessions];
      }
      totalAll += 1;
      if (summary.series === getSeries()) totalInSeries += 1;
    }
  }

  async function refreshList({ quiet = true } = {}) {
    try {
      const ctx = getCurrentStoryContext() || {};
      const storyDigest = await computeStoryDigest(ctx.storyText || "");
      const params = new URLSearchParams();
      if (scope === "all") params.set("all", "1");
      else params.set("series", getSeries());
      if (searchQuery.trim()) params.set("q", searchQuery.trim());
      if (ctx.runId) params.set("runId", ctx.runId);
      if (storyDigest) params.set("storyDigest", storyDigest);
      const data = await request(`?${params.toString()}`);
      sessions = Array.isArray(data.sessions) ? data.sessions : [];
      totalAll = Number(data.totalAll) || 0;
      totalInSeries = Number(data.totalInSeries) || 0;
      matchedSessionId = String(data.matchedSessionId || "");
      matchedSessionSeries = String(data.matchedSessionSeries || "");
      listLoaded = true;
      if (currentSessionId) {
        const hit = sessions.find((item) => item.id === currentSessionId);
        if (hit) {
          currentSessionMeta = hit;
        } else if (currentSessionMeta) {
          currentSessionMeta = {
            ...currentSessionMeta,
            isCurrentStory: Boolean(matchedSessionId && currentSessionId === matchedSessionId)
          };
        }
      }
      draw();
      return data;
    } catch (error) {
      if (!quiet) {
        saveState = "error";
        saveError = error.message || "加载历史失败";
        draw();
      }
      return null;
    }
  }

  function saveNow({ force = false, adoptedRunId, adoptedStoryText, status } = {}) {
    clearSaveTimer();
    if (!plan.hasContent) return Promise.resolve(null);
    const capturedSeries = getSeries();
    const capturedSnapshot = plan.exportSnapshot();
    const capturedSig = snapshotSignature(capturedSnapshot, capturedSeries);
    const capturedSessionId = currentSessionId;
    const capturedEpoch = sessionEpoch;
    const hasAdoptionUpdate = adoptedRunId !== undefined || adoptedStoryText !== undefined || status !== undefined;
    if (!force && !hasAdoptionUpdate && capturedSessionId && capturedSig === lastSavedSignature) {
      return Promise.resolve(currentSessionMeta);
    }
    const task = async () => {
      const stillSameEpoch = sessionEpoch === capturedEpoch;
      const targetId = stillSameEpoch ? (currentSessionId || capturedSessionId) : capturedSessionId;
      saveState = "saving";
      saveError = "";
      draw();
      try {
        const body = {
          ...(targetId ? { id: targetId } : {}),
          series: capturedSeries,
          snapshot: capturedSnapshot,
          ...(adoptedRunId !== undefined ? { adoptedRunId } : {}),
          ...(adoptedStoryText !== undefined ? { adoptedStoryText } : {}),
          ...(status !== undefined ? { status } : {})
        };
        const data = await request("", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body)
        });
        if (data?.session) {
          const stillActive = sessionEpoch === capturedEpoch;
          if (stillActive) {
            currentSessionId = data.session.id;
            lastSavedSignature = capturedSig;
          }
          if (hasAdoptionUpdate) {
            matchedSessionId = data.session.id;
            matchedSessionSeries = data.session.series;
          }
          const summary = {
            ...data.session,
            isCurrentStory: Boolean(matchedSessionId && data.session.id === matchedSessionId)
          };
          if (stillActive) currentSessionMeta = summary;
          upsertSessionInList(summary);
          saveState = "saved";
          saveError = "";
          draw();
          return summary;
        }
        return null;
      } catch (error) {
        saveState = "error";
        saveError = error?.message || "自动保存失败";
        draw();
        return null;
      }
    };
    saveChain = saveChain.then(task, task);
    return saveChain;
  }

  function scheduleSave(delayMs = SAVE_DEBOUNCE_MS) {
    if (!plan.hasContent) return;
    clearSaveTimer();
    saveTimer = setTimeout(() => {
      saveTimer = null;
      void saveNow();
    }, delayMs);
  }

  async function markAdopted({ runId = "", storyText = "" } = {}) {
    if (plan.hasContent) {
      return await saveNow({
        force: true,
        adoptedRunId: runId,
        adoptedStoryText: storyText,
        status: "adopted"
      });
    }
    if (!currentSessionId) return null;
    try {
      const data = await request(`/${encodeURIComponent(currentSessionId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ adoptedRunId: runId, adoptedStoryText: storyText, status: "adopted" })
      });
      if (data?.session) {
        matchedSessionId = data.session.id;
        matchedSessionSeries = data.session.series;
        currentSessionMeta = { ...data.session, isCurrentStory: true };
        upsertSessionInList(currentSessionMeta);
        draw();
        return currentSessionMeta;
      }
    } catch {}
    return null;
  }

  async function linkRunToAdoptedSession(runId, storyText) {
    if (!runId) return null;
    const digest = await computeStoryDigest(storyText || "");
    const targetId = currentSessionId && (!digest || !currentSessionMeta?.adoptedStoryDigest || currentSessionMeta.adoptedStoryDigest === digest)
      ? currentSessionId
      : (matchedSessionId || "");
    if (!targetId) return null;
    try {
      const data = await request(`/${encodeURIComponent(targetId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ adoptedRunId: runId, ...(storyText ? { adoptedStoryText: storyText } : {}), status: "adopted" })
      });
      if (data?.session) {
        matchedSessionId = data.session.id;
        matchedSessionSeries = data.session.series;
        if (currentSessionId === data.session.id) {
          currentSessionMeta = { ...data.session, isCurrentStory: true };
        }
        upsertSessionInList({ ...data.session, isCurrentStory: true });
        draw();
        return data.session;
      }
    } catch {}
    return null;
  }

  async function loadSession(id, { autoRestored = false, viewMode = "plan" } = {}) {
    if (!id || busy || plan.pendingKind) return false;
    clearSaveTimer();
    if (currentSessionId && currentSessionId !== id && plan.hasContent) {
      await saveNow();
    }
    busy = true;
    draw();
    try {
      const data = await request(`/${encodeURIComponent(id)}`);
      if (!data?.snapshot || !data?.session) return false;
      onBeforeSwitch();
      if (data.session.series && data.session.series !== getSeries()) {
        setSeries(data.session.series);
      }
      plan.loadSnapshot(data.snapshot, { viewMode });
      sessionEpoch += 1;
      currentSessionId = data.session.id;
      currentSessionMeta = {
        ...data.session,
        isCurrentStory: Boolean(matchedSessionId && data.session.id === matchedSessionId)
      };
      autoRestoredForStory = Boolean(autoRestored && currentSessionMeta.isCurrentStory);
      lastSavedSignature = snapshotSignature(plan.exportSnapshot(), data.session.series);
      saveState = "saved";
      saveError = "";
      onAfterLoad(currentSessionMeta);
      if (typeof window !== "undefined" && Number(window.innerWidth) > 0 && window.innerWidth < 1080) {
        sidebarOpen = false;
      }
      render({ forceDraftRender: true });
      return true;
    } catch (error) {
      saveState = "error";
      saveError = error?.message || "加载历史规划失败";
      draw();
      return false;
    } finally {
      busy = false;
      draw();
    }
  }

  async function cloneSession(id = currentSessionId) {
    if (!id || busy || plan.pendingKind) return false;
    if (id === currentSessionId && plan.hasContent) {
      await saveNow();
    }
    busy = true;
    draw();
    try {
      const data = await request(`/${encodeURIComponent(id)}/clone`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({})
      });
      if (!data?.snapshot || !data?.session) return false;
      onBeforeSwitch();
      if (data.session.series && data.session.series !== getSeries()) {
        setSeries(data.session.series);
      }
      plan.loadSnapshot(data.snapshot, { viewMode: "plan" });
      sessionEpoch += 1;
      currentSessionId = data.session.id;
      currentSessionMeta = { ...data.session, isCurrentStory: false };
      autoRestoredForStory = false;
      lastSavedSignature = snapshotSignature(plan.exportSnapshot(), data.session.series);
      saveState = "saved";
      saveError = "";
      upsertSessionInList(currentSessionMeta);
      onAfterLoad(currentSessionMeta);
      render({ forceDraftRender: true });
      return true;
    } catch (error) {
      saveState = "error";
      saveError = error?.message || "复制规划失败";
      draw();
      return false;
    } finally {
      busy = false;
      draw();
    }
  }

  async function renameSession(id) {
    if (!id || busy || plan.pendingKind) return false;
    const target = sessions.find((item) => item.id === id) || (currentSessionId === id ? currentSessionMeta : null);
    const nextTitle = prompt("修改这条规划的标题：", target?.title || "");
    if (nextTitle === null || nextTitle === undefined) return false;
    const trimmed = String(nextTitle).trim();
    if (!trimmed || trimmed === target?.title) return false;
    busy = true;
    draw();
    try {
      const data = await request(`/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ customTitle: trimmed })
      });
      if (data?.session) {
        if (currentSessionId === id) {
          currentSessionMeta = {
            ...data.session,
            isCurrentStory: Boolean(matchedSessionId && id === matchedSessionId)
          };
        }
        upsertSessionInList(data.session);
        draw();
        return true;
      }
      return false;
    } catch (error) {
      saveState = "error";
      saveError = error?.message || "重命名失败";
      draw();
      return false;
    } finally {
      busy = false;
      draw();
    }
  }

  async function deleteSession(id) {
    if (!id || busy || plan.pendingKind) return false;
    const target = sessions.find((item) => item.id === id) || (currentSessionId === id ? currentSessionMeta : null);
    const label = target?.title ? `「${target.title}」` : "这条历史规划";
    if (!confirm(`确定删除 ${label} 吗？删除后无法恢复。`)) return false;
    busy = true;
    draw();
    try {
      await request(`/${encodeURIComponent(id)}`, { method: "DELETE" });
      sessions = sessions.filter((item) => item.id !== id);
      totalAll = Math.max(0, totalAll - 1);
      if (target?.series === getSeries()) totalInSeries = Math.max(0, totalInSeries - 1);
      if (matchedSessionId === id) {
        matchedSessionId = "";
        matchedSessionSeries = "";
      }
      if (currentSessionId === id) {
        clearSaveTimer();
        sessionEpoch += 1;
        currentSessionId = "";
        currentSessionMeta = null;
        autoRestoredForStory = false;
        lastSavedSignature = "";
        saveState = "idle";
        onResetToNew();
      }
      draw();
      return true;
    } catch (error) {
      saveState = "error";
      saveError = error?.message || "删除失败";
      draw();
      return false;
    } finally {
      busy = false;
      draw();
    }
  }

  async function startNewSession() {
    if (busy || plan.pendingKind) return false;
    clearSaveTimer();
    if (plan.hasContent) {
      await saveNow();
    }
    sessionEpoch += 1;
    currentSessionId = "";
    currentSessionMeta = null;
    autoRestoredForStory = false;
    lastSavedSignature = "";
    saveState = "idle";
    saveError = "";
    onResetToNew();
    draw();
    return true;
  }

  async function onModalOpen() {
    const data = await refreshList({ quiet: true });
    if (!data) return;
    if (!plan.hasContent && !plan.pendingKind && !currentSessionId) {
      if (matchedSessionId) {
        await loadSession(matchedSessionId, { autoRestored: true, viewMode: "plan" });
        return;
      }
      if (sessions.length > 0) {
        await loadSession(sessions[0].id, { autoRestored: false, viewMode: "plan" });
      }
    }
  }

  function onSeriesChanged() {
    clearSaveTimer();
    sessionEpoch += 1;
    currentSessionId = "";
    currentSessionMeta = null;
    autoRestoredForStory = false;
    lastSavedSignature = "";
    saveState = "idle";
    saveError = "";
    void refreshList({ quiet: true });
  }

  function isCurrentCleanlySaved() {
    if (!plan.hasContent) return true;
    if (!currentSessionId) return false;
    return snapshotSignature(plan.exportSnapshot(), getSeries()) === lastSavedSignature;
  }

  function toggleSidebar(force) {
    sidebarOpen = typeof force === "boolean" ? force : !sidebarOpen;
    if (sidebarOpen && plan.viewMode === "draft") {
      plan.setViewMode("plan");
      render({ forceDraftRender: false });
      return;
    }
    draw();
  }

  function draw(externalBusy = false) {
    const effectiveBusy = Boolean(externalBusy || busy || plan.pendingKind);
    const bodyEl = find("#directorPlanBody");
    const colEl = find("#directorPlanHistoryCol");
    const toggleBtn = find("#directorPlanHistoryToggle");
    const resetBtn = find("#directorPlanReset");
    const count = scope === "all" ? totalAll : totalInSeries;
    const badgeCount = totalAll > 0 ? totalAll : count;

    if (bodyEl) bodyEl.classList.toggle("is-history-collapsed", !sidebarOpen);
    if (colEl) {
      colEl.classList.toggle("hidden", !sidebarOpen);
      colEl.setAttribute("aria-hidden", sidebarOpen ? "false" : "true");
    }
    if (toggleBtn) {
      toggleBtn.classList.toggle("is-open", sidebarOpen);
      toggleBtn.setAttribute("aria-expanded", sidebarOpen ? "true" : "false");
      const countEl = toggleBtn.querySelector?.(".dp-history-count-badge");
      if (countEl) {
        countEl.textContent = String(badgeCount);
        countEl.hidden = badgeCount === 0;
      }
    }
    if (resetBtn) {
      resetBtn.classList.toggle("is-hidden-by-sidebar", sidebarOpen);
    }

    renderStoryLinkBar(effectiveBusy);

    const listHost = find("#directorPlanHistoryList");
    const countLabel = find("#directorPlanHistoryCount");
    const seriesScopeBtn = find("#directorPlanHistoryScopeSeries");
    const allScopeBtn = find("#directorPlanHistoryScopeAll");
    const newBtn = find("#directorPlanHistoryNew");
    const footStatus = find("#directorPlanHistorySaveStatus");

    if (countLabel) {
      countLabel.textContent = `${sessions.length} 条`;
    }
    if (seriesScopeBtn) {
      seriesScopeBtn.textContent = `本系列 · ${truncate(getSeries(), 8)}`;
      seriesScopeBtn.classList.toggle("is-active", scope === "series");
      seriesScopeBtn.setAttribute("aria-selected", scope === "series" ? "true" : "false");
    }
    if (allScopeBtn) {
      allScopeBtn.classList.toggle("is-active", scope === "all");
      allScopeBtn.setAttribute("aria-selected", scope === "all" ? "true" : "false");
    }
    if (newBtn) newBtn.disabled = effectiveBusy;

    if (footStatus) {
      if (saveState === "saving") {
        footStatus.className = "dp-history-saved-dot is-saving";
        footStatus.textContent = "正在自动保存…";
      } else if (saveState === "error") {
        footStatus.className = "dp-history-saved-dot is-error";
        footStatus.textContent = saveError || "自动保存失败";
      } else if (saveState === "saved" || currentSessionId) {
        footStatus.className = "dp-history-saved-dot";
        footStatus.textContent = "已自动保存";
      } else {
        footStatus.className = "dp-history-saved-dot is-idle";
        footStatus.textContent = "新规划（发消息后自动保存）";
      }
    }

    if (!listHost) return;
    const listSig = JSON.stringify([
      effectiveBusy,
      scope,
      searchQuery,
      currentSessionId,
      matchedSessionId,
      listLoaded,
      sessions.map((s) => [s.id, s.title, s.status, s.turnCount, s.openTopicCount, s.updatedAt, s.series, s.isCurrentStory, s.snippet])
    ]);
    if (listSig === lastListSignature) return;
    lastListSignature = listSig;

    if (!sessions.length) {
      const emptyMsg = searchQuery.trim()
        ? "没有匹配的历史规划"
        : scope === "series"
          ? `「${escapeHtml(getSeries())}」还没有保存过的规划，开始对话后会自动保存在这里。`
          : "还没有保存过的故事规划，开始对话后会自动保存在这里。";
      listHost.innerHTML = `<div class="dp-history-empty">${emptyMsg}</div>`;
      return;
    }

    listHost.innerHTML = sessions.map((item) => {
      const active = item.id === currentSessionId;
      const isCurrentStory = Boolean(item.isCurrentStory || (matchedSessionId && item.id === matchedSessionId));
      const badges = [];
      if (isCurrentStory) {
        badges.push(`<span class="dp-hbadge dp-hbadge-current">当前故事</span>`);
      }
      if (item.status === "adopted") {
        badges.push(`<span class="dp-hbadge dp-hbadge-adopted">已采纳</span>`);
      } else if (item.status === "drafted" || item.hasDraft) {
        badges.push(`<span class="dp-hbadge dp-hbadge-drafted">已成稿</span>`);
      } else {
        const openNote = item.openTopicCount > 0 ? ` · 待决 ${item.openTopicCount} 项` : "";
        badges.push(`<span class="dp-hbadge dp-hbadge-planning">规划中${openNote}</span>`);
      }
      if (scope === "all" && item.series) {
        badges.push(`<span class="dp-hbadge dp-hbadge-series">${escapeHtml(truncate(item.series, 8))}</span>`);
      }
      const turns = item.turnCount > 0 ? `${item.turnCount} 轮 · ` : "";
      const timeText = formatRelativeTime(item.updatedAt);
      const disabledAttr = effectiveBusy ? " disabled" : "";
      return `<article class="dp-history-item${active ? " is-active" : ""}" data-dp-history-select="${escapeHtml(item.id)}" tabindex="0" role="button" aria-pressed="${active ? "true" : "false"}">
        <div class="dp-history-item-top">
          <span class="dp-history-item-title" title="${escapeHtml(item.title)}">${escapeHtml(item.title)}</span>
        </div>
        <div class="dp-history-item-badges">${badges.join("")}</div>
        ${item.snippet ? `<p class="dp-history-item-snippet">${escapeHtml(item.snippet)}</p>` : ""}
        <div class="dp-history-item-foot">
          <span>${escapeHtml(turns + timeText)}</span>
          <div class="dp-history-item-ops">
            <button type="button" class="dp-history-op" data-dp-history-clone="${escapeHtml(item.id)}" title="复制出一条新规划用于修订"${disabledAttr}>复制</button>
            <button type="button" class="dp-history-op" data-dp-history-rename="${escapeHtml(item.id)}" title="重命名"${disabledAttr}>改名</button>
            <button type="button" class="dp-history-op is-danger" data-dp-history-delete="${escapeHtml(item.id)}" title="删除"${disabledAttr}>删</button>
          </div>
        </div>
      </article>`;
    }).join("");
  }

  function renderStoryLinkBar(effectiveBusy) {
    const bar = find("#directorPlanStoryLinkBar");
    if (!bar) return;
    const isLinked = Boolean(
      currentSessionId
      && (currentSessionId === matchedSessionId || currentSessionMeta?.isCurrentStory)
    );
    const ctx = getCurrentStoryContext() || {};
    const sig = JSON.stringify([isLinked, autoRestoredForStory, Boolean(ctx.inStoryboard), effectiveBusy, currentSessionId]);
    if (sig === lastStoryLinkSignature) return;
    lastStoryLinkSignature = sig;
    bar.hidden = !isLinked;
    if (!isLinked) {
      bar.innerHTML = "";
      return;
    }
    const headline = autoRestoredForStory
      ? (ctx.inStoryboard ? "已自动找回当前分镜故事的原规划" : "已自动找回当前故事的原规划")
      : (ctx.inStoryboard ? "已关联当前分镜故事的原规划" : "已关联当前故事的原规划");
    bar.innerHTML = `<div class="dp-story-link-copy">
      <span aria-hidden="true">🔗</span>
      <span><strong>${escapeHtml(headline)}</strong> · 可直接接着聊并重出成稿，或另存一版保留原策划</span>
    </div>
    <div class="dp-story-link-actions">
      <button type="button" class="dp-story-link-btn" data-dp-history-clone-current${effectiveBusy ? " disabled" : ""}>另存一版修订</button>
    </div>`;
  }

  function bind() {
    find("#directorPlanHistoryToggle")?.addEventListener("click", () => {
      toggleSidebar();
    });
    find("#directorPlanHistoryNew")?.addEventListener("click", () => {
      void startNewSession();
    });
    find("#directorPlanHistoryScopeSeries")?.addEventListener("click", () => {
      if (scope === "series") return;
      scope = "series";
      draw();
      void refreshList({ quiet: true });
    });
    find("#directorPlanHistoryScopeAll")?.addEventListener("click", () => {
      if (scope === "all") return;
      scope = "all";
      draw();
      void refreshList({ quiet: true });
    });
    find("#directorPlanHistorySearch")?.addEventListener("input", (event) => {
      searchQuery = String(event.target?.value || "");
      if (searchTimer !== null) clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        searchTimer = null;
        void refreshList({ quiet: true });
      }, SEARCH_DEBOUNCE_MS);
    });
    find("#directorPlanHistoryList")?.addEventListener("click", (event) => {
      const cloneBtn = event.target?.closest?.("[data-dp-history-clone]");
      if (cloneBtn) {
        event.stopPropagation();
        return void cloneSession(cloneBtn.dataset.dpHistoryClone);
      }
      const renameBtn = event.target?.closest?.("[data-dp-history-rename]");
      if (renameBtn) {
        event.stopPropagation();
        return void renameSession(renameBtn.dataset.dpHistoryRename);
      }
      const deleteBtn = event.target?.closest?.("[data-dp-history-delete]");
      if (deleteBtn) {
        event.stopPropagation();
        return void deleteSession(deleteBtn.dataset.dpHistoryDelete);
      }
      const card = event.target?.closest?.("[data-dp-history-select]");
      if (card) {
        return void loadSession(card.dataset.dpHistorySelect);
      }
    });
    find("#directorPlanHistoryList")?.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      const card = event.target?.closest?.("[data-dp-history-select]");
      if (!card || event.target !== card) return;
      event.preventDefault();
      void loadSession(card.dataset.dpHistorySelect);
    });
    find("#directorPlanStoryLinkBar")?.addEventListener("click", (event) => {
      const btn = event.target?.closest?.("[data-dp-history-clone-current]");
      if (btn && currentSessionId) void cloneSession(currentSessionId);
    });
  }

  return {
    get sidebarOpen() { return sidebarOpen; },
    get scope() { return scope; },
    get sessions() { return sessions; },
    get currentSessionId() { return currentSessionId; },
    get currentSessionMeta() { return currentSessionMeta; },
    get matchedSessionId() { return matchedSessionId; },
    get saveState() { return saveState; },
    get busy() { return busy; },
    bind,
    draw,
    toggleSidebar,
    refreshList,
    onModalOpen,
    onSeriesChanged,
    saveNow,
    scheduleSave,
    markAdopted,
    linkRunToAdoptedSession,
    loadSession,
    cloneSession,
    renameSession,
    deleteSession,
    startNewSession,
    isCurrentCleanlySaved
  };
}

function formatRelativeTime(iso) {
  if (!iso) return "";
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return "";
  const diffMs = Date.now() - time;
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return "刚刚";
  if (diffMin < 60) return `${diffMin}分钟前`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}小时前`;
  const d = new Date(time);
  const now = new Date();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  if (d.getFullYear() === yesterday.getFullYear() && d.getMonth() === yesterday.getMonth() && d.getDate() === yesterday.getDate()) {
    return `昨天 ${hh}:${mm}`;
  }
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${month}-${day}`;
}

function truncate(text, max) {
  const value = String(text || "");
  return value.length > max ? `${value.slice(0, Math.max(0, max - 1))}…` : value;
}

function escapeHtml(text) {
  return String(text ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
